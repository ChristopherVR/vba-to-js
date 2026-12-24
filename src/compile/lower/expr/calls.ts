// Calls and indexes, lowered from the semantic invocation of each node: a compiled procedure
// called natively (with its receiver), a library function, an array element, a late-bound member
// of an object, a default member, or a name only the host knows.
import { argumentsOf } from '../../../order/deferred';
import { declaredLength, lengthTypeOf } from '../../../order/declared-length';
import type { AddressOfExpression, Argument, Expression, Statement } from 'vba-interpreter/lang';
import type {
	Binding,
	BoundProcedure,
	CallSite,
	DeclareSymbol,
	Invocation,
	LibraryFunction,
	PropertyGroup,
	VariableSymbol,
} from 'vba-interpreter/semantic';
import { lenOfType } from 'vba-interpreter/runtime';
import { scalarType, VARIANT } from 'vba-interpreter/semantic';
import { libraryKey } from '../../abi/library-key';
import { interfaceMember as qualified } from '../../abi/interface-member';
import { array, arrow, call, lit, method, prop, rt, rtCall } from '../../ir/build';
import type { JsExpr, JsId } from '../../ir/nodes';
import { listsObjects } from '../analysis';
import { ME } from '../context';
import { LowerError } from '../errors';
import { callMethod, evaluatedFirst, foundLast, objectLast } from './receiver';
import { ERL_AT_ERROR } from '../internal';
import type { Lowering } from '../lowering';
import { storageVtOf, type Lowered } from '../repr';
import { ArgumentLowerer } from './args';
import { NativeArgumentLowerer } from './native-args';
import { createObject } from './objects';
import { runsMore } from '../../../order/runs-code';

type Use = 'value' | 'statement';

const variant = (expr: JsExpr): Lowered => ({
	expr,
	repr: { kind: 'value', vt: 12 },
	type: VARIANT,
});

/** Library parameters that are Variants: an element given to one locks the array it is in. */
const TAKES_VARIANT: Readonly<Record<string, readonly number[]>> = {
	Left: [0],
	Right: [0],
	Mid: [0],
	Round: [0],
	IIf: [1, 2],
};

/** The call site of a procedure invoked without arguments. */
const NO_ARGS: CallSite = { params: [], rest: [] };

export class CallLowerer {
	readonly args: ArgumentLowerer;
	readonly native: NativeArgumentLowerer;

	constructor(private readonly L: Lowering) {
		this.args = new ArgumentLowerer(L);
		this.native = new NativeArgumentLowerer(L, this.args);
	}

	value(node: Expression, target: Expression, args: readonly Argument[]): Lowered {
		const { elements } = this.L.ctx;
		const result = this.invoke(node, target, args, 'value');
		return this.L.ctx.elements === elements ? result : this.L.held.called(result);
	}

	statement(node: Expression | Statement, target: Expression, args: readonly Argument[]): JsExpr {
		return this.invoke(node, target, args, 'statement').expr;
	}

	/** The `VbaArray` an array expression holds (an array variable, or a Value holding one). */
	arrayOf(target: Expression): JsExpr {
		const b = this.L.ctx.bound.binding(target);
		// An element of a ParamArray reaches the caller's variable itself.
		if (b?.kind === 'param' && b.symbol.paramArray)
			return rtCall('arrayOf', this.L.ctx.frame.get(b.symbol) as JsId);
		const l = this.L.expr(target);
		return l.repr.kind === 'array' ? l.expr : rtCall('arrayOf', this.L.coerce.toValue(l));
	}

	invocation(node: Expression | Statement): Invocation {
		const inv = this.L.ctx.bound.invocation(node);
		// `obj!key(args)` indexes what the default member returned for the key.
		if (inv?.kind === 'member' && node.kind === 'CallOrIndex')
			return node.target.kind === 'DictionaryAccess' ? { kind: 'dynamic' } : inv;
		if (inv) return inv;
		// A procedure used as a qualifier (`Items.Add x`, Items a Property Get) has no invocation of
		// its own: its reader is called with no arguments.
		const b =
			node.kind === 'Name' || node.kind === 'MemberAccess'
				? this.L.ctx.bound.binding(node as Expression)
				: null;
		if (b?.kind === 'procedure') return { kind: 'call', group: b.group, site: NO_ARGS };
		throw new LowerError('Unbound call', node.span);
	}

	private invoke(
		node: Expression | Statement,
		target: Expression,
		args: readonly Argument[],
		use: Use,
	): Lowered {
		const inv = this.invocation(node);
		switch (inv.kind) {
			case 'call':
				if (inv.indexResult) return this.indexResult(target, inv.group, args);
				return this.procedure(target, inv.group, inv.site, use);
			case 'library':
				return this.library(inv.entry, inv.site, target, inv);
			case 'declare':
				return this.declared(inv.symbol, args);
			case 'index':
				return this.element(target, args, inv.elementType);
			case 'member':
				return this.member(target, inv.name, args, use);
			case 'dynamic':
				// `a()` is the whole array.
				return inv.whole ? this.L.expr(target) : this.dynamic(target, args, use);
		}
	}

	/** A `Declare`d procedure: the host's function for it (`$.dll`), or error 445. */
	declared(symbol: DeclareSymbol, args: readonly Argument[]): Lowered {
		const id = this.L.ctx.program.declares.get(symbol) as JsId;
		const { values, named } = this.args.late(args, true);
		return {
			expr: this.L.settle(rtCall('dll', id, values, ...(named ? [named] : []))),
			repr: { kind: 'value', vt: 12 },
			type: symbol.returns ?? VARIANT,
		};
	}

	/** `AddressOf p`: an opaque address, always the same one for a procedure. */
	addressOf(e: AddressOfExpression): Lowered {
		const b = this.L.ctx.bound.binding(e.procedure);
		const proc = b?.kind === 'procedure' ? b.group.any : null;
		return {
			expr: proc ? rtCall('procPtr', lit(proc.qualifiedName)) : rtCall('raise', lit(35)),
			repr: { kind: 'value', vt: 20 },
			type: this.L.typeOf(e),
		};
	}

	/** Which interface an object is held as, for ObjPtr: 0 for its own class. */
	private interfaceSlot(e: Expression): number {
		const t = this.L.typeOf(e);
		const m = t.kind === 'object' && t.classModule ? this.L.ctx.bound.module(t.classModule) : null;
		return m ? [...this.L.ctx.program.analysis.interfaces].indexOf(m) + 1 : 0;
	}

	/** A compiled procedure, called natively; through an interface it stays late-bound. */
	private procedure(target: Expression, group: PropertyGroup, site: CallSite, use: Use): Lowered {
		const proc = use === 'statement' ? (group.method ?? group.get) : group.reader;
		if (!proc) throw new LowerError(`${group.name} cannot be called here`, target.span);
		const binding = this.L.ctx.bound.binding(target) ?? null;
		if (this.isLate(target, binding, proc)) return this.lateProcedure(target, proc, site, use);
		const id = this.L.ctx.program.procs.get(proc);
		if (!id) throw new LowerError(`No code for ${proc.qualifiedName}`, target.span);
		const backs: JsId[] = [];
		const { args: native, drops } = this.native.lower(proc, site, backs);
		const receiver = this.receiver(target, binding, proc, site, drops, use);
		const given = [...site.params.map((a) => a?.expression), ...site.rest];
		const callExpr = callMethod(this.L, id, receiver, native, given);
		const called = this.L.held.returned(
			receiver,
			this.L.settleProc(callExpr, this.L.ctx.program.isAsync(proc)),
		);
		const settled = backs.length > 0 ? rtCall('back', called, ...backs) : called;
		const ret = this.L.ctx.program.sigs.returns(proc);
		if (!ret) return variant(settled);
		return { expr: this.kept(settled, proc), repr: ret, type: proc.returnType ?? VARIANT };
	}

	/** An object a call returned lives until the statement ends, whatever variable lets go of it. */
	private kept(result: JsExpr, proc: BoundProcedure): JsExpr {
		const { lifetime, statement, bound } = this.L.ctx;
		const type = proc.returnType;
		if (!lifetime || !statement || type?.kind === 'scalar' || !runsMore(bound, statement))
			return result;
		this.L.ctx.pins++;
		return rtCall('keep', result);
	}

	/**
	 * `Items(1)` where `Items` is a reader without parameters: call it, then index its result (an
	 * array element or the default member) with the arguments.
	 */
	private indexResult(
		target: Expression,
		group: PropertyGroup,
		args: readonly Argument[],
	): Lowered {
		const v = this.L.coerce.toValue(this.result(target, group));
		const { values, named } = this.args.late(args);
		return this.item(v, args, values, named);
	}

	/** An element of the array `v` holds, or what the default member of its object gives. */
	private item(
		v: JsExpr,
		args: readonly Argument[],
		values: JsExpr,
		named: JsExpr | null,
	): Lowered {
		const base = this.L.held.receiver(
			v,
			args.map((a) => a.value),
		);
		const read = this.L.settle(rtCall('idx', base, values, ...(named ? [named] : [])));
		return variant(this.L.held.returned(base, read));
	}

	/** What a reader called without arguments returns. */
	result(target: Expression, group: PropertyGroup): Lowered {
		return this.procedure(target, group, NO_ARGS, 'value');
	}

	/** Whether the class of the object a call is made on decides the procedure: an interface. */
	private isLate(target: Expression, b: Binding | null, proc: BoundProcedure): boolean {
		return (
			b?.kind === 'procedure' &&
			b.receiver === 'object' &&
			target.kind === 'MemberAccess' &&
			proc.module.hasMe &&
			proc.module.kind !== 'document' &&
			this.L.ctx.program.analysis.interfaces.has(proc.module)
		);
	}

	/**
	 * The instance argument a procedure needs: none, `$me` or an object's instance, held when its
	 * arguments, evaluated or converted (`drops`), can drop it.
	 */
	private receiver(
		target: Expression,
		b: Binding | null,
		proc: BoundProcedure,
		site: CallSite,
		drops: boolean,
		use: Use,
	): JsExpr | null {
		const module = proc.module;
		if (!module.hasMe) return null;
		if (module.kind === 'document') {
			return module === this.L.ctx.module ? ME : this.L.exprs.names.document(module);
		}
		if (b?.kind === 'procedure' && b.receiver === 'object' && target.kind === 'MemberAccess') {
			const later = [...site.params.map((a) => a?.expression), ...site.rest];
			const object = this.L.exprs.names.object(target);
			if (objectLast(this.L, later)) return rtCall('self', object);
			return rtCall('self', this.on(object, later, use, drops));
		}
		return ME;
	}

	/** The object of a call; that of a call statement goes with the statement. */
	private on(
		object: JsExpr,
		later: readonly (Expression | null | undefined)[],
		use: Use,
		drops = false,
	): JsExpr {
		const { held } = this.L;
		return use === 'statement'
			? held.lend(object, later, drops)
			: held.receiver(object, later, drops);
	}

	/** A member of an interface class: whichever class the object is decides the code. */
	private lateProcedure(
		target: Expression,
		proc: BoundProcedure,
		site: CallSite,
		use: Use,
	): Lowered {
		if (target.kind !== 'MemberAccess')
			throw new LowerError('Late call without object', target.span);
		const given = site.params.map((a) => a?.expression ?? null);
		const object = this.on(this.L.exprs.names.object(target), [...given, ...site.rest], use);
		const items = proc.params.flatMap((p, i) => {
			if (p.paramArray) return [...this.args.rest(site).items];
			const a = site.params[i];
			if (!a?.expression) return [rt('MISSING')];
			return [a.passing === 'ref' ? this.args.passed(a.expression) : this.L.value(a.expression)];
		});
		const sources = proc.params.flatMap((p, i) =>
			p.paramArray ? [...site.rest] : [given[i] ?? null],
		);
		const values = this.L.held.list(sources, items);
		const fn = use === 'statement' ? 'mcall' : 'mget';
		const result = rtCall(fn, object, lit(qualified(proc.module.name, proc.name)), array(values));
		return variant(this.L.held.returned(object, this.L.settle(result)));
	}

	private library(
		entry: LibraryFunction,
		site: CallSite,
		target: Expression,
		facts: { readonly typedLength?: number; readonly typedArgument?: boolean },
	): Lowered {
		const { ctx } = this.L;
		if (ctx.module.basic && facts.typedLength !== undefined) {
			// `Len(v)` of a variable declared numeric, Boolean or Date: the byte size of its type.
			const { v } = lenOfType(facts.typedLength) as { v: number };
			return { expr: lit(v), repr: { kind: 'raw', vt: 3 }, type: scalarType('Long') };
		}
		const size = ctx.module.basic
			? undefined
			: declaredLength(ctx.bound, entry.name, site.params[0]?.expression);
		if (size) {
			const type = lengthTypeOf(size);
			return { expr: lit(size.bytes), repr: { kind: 'raw', vt: type.vt as 2 | 3 }, type };
		}
		// An argument that may be an object has its default member read, which may answer later.
		const mayRead =
			entry.convention !== 'special' &&
			[...site.params.map((a) => a?.expression), ...site.rest].some((e) => {
				if (!e) return false;
				const t = this.L.typeOf(e);
				return t.kind === 'object' || t.kind === 'variant' || listsObjects(entry, t);
			});
		// The default member of one argument may drop another.
		const sources = [...site.params.map((a) => a?.expression), ...site.rest];
		const through =
			mayRead &&
			this.L.ctx.lifetime &&
			sources.length > 1 &&
			sources.some((e) => this.L.held.holds(e));
		const finished = (expr: JsExpr): JsExpr => {
			const settled = entry.async || mayRead ? this.L.settle(expr) : expr;
			return through ? this.L.held.after(sources, settled) : settled;
		};
		const result = (expr: JsExpr): Lowered => ({
			expr: finished(expr),
			repr: { kind: 'value', vt: 12 },
			type: entry.returns,
			...(entry.mayReturnObject ? {} : { simple: true as const }),
		});
		// `VBA.Width 1, 5` is the statement `Width #1, 5`.
		if (entry.runtime === 'fileWidth')
			return result(rtCall('fWidth', ...this.args.library(site, through)));
		if (entry.name === 'CallByName' && !this.L.ctx.module.basic) {
			const [object, name, type] = site.params.map((a) => a?.expression);
			if (object && name && type) {
				const { items } = this.args.rest({
					...site,
					restPassing: site.rest.map((e) => (e && this.args.isReference(e) ? 'ref' : 'temp')),
				} as CallSite);
				const values = array(this.L.held.list(site.rest, items));
				return variant(
					this.L.settle(
						rtCall(
							'callBy',
							this.L.value(object),
							this.L.simpleValue(name),
							this.L.simpleValue(type),
							values,
						),
					),
				);
			}
		}
		if (entry.convention === 'special') return result(this.special(entry, site, target));
		const args = entry.paramArray
			? this.args.libraryRest(site, entry.params.length - 1, through)
			: this.args.library(site, through, TAKES_VARIANT[entry.name], argumentsOf(entry.name));
		const fn = prop(rt('B'), libraryKey(entry.runtime ?? ''));
		// CDate(3000000) raises 6 from a literal or typed operand, 13 from a Variant.
		if (entry.convention === 'conversion' && facts.typedArgument) args.push(lit(true));
		if (entry.convention === 'compare') {
			args.unshift(lit(this.L.ctx.module.options.compareText));
		}
		return result(call(fn, ...args));
	}

	private special(entry: LibraryFunction, site: CallSite, target: Expression): JsExpr {
		const arg = (i: number): Expression | null => site.params[i]?.expression ?? null;
		switch (entry.name.toLowerCase()) {
			case 'array':
				return rtCall(
					'arrOf',
					...this.args.libraryRest(site, 0),
					lit(target.kind === 'MemberAccess' ? 0 : this.L.ctx.module.options.base),
				);
			case 'dimarray':
				return call(
					prop(rt('B'), libraryKey('basicDimArray')),
					array(site.rest.map((e) => (e ? this.L.simpleValue(e) : rt('MISSING')))),
					lit(this.L.ctx.module.options.base),
				);
			case 'lbound':
			case 'ubound': {
				const a = arg(0);
				if (!a) return rtCall('raise', lit(449));
				const l = this.L.expr(a);
				const value = l.repr.kind === 'array' ? null : this.L.coerce.toValue(l);
				// An object is a type mismatch, also one whose default member gives an array.
				const holder = value ?? l.expr;
				const dim = arg(1);
				const fn = entry.name.toLowerCase() === 'lbound' ? 'lb' : 'ub';
				return dim ? rtCall(fn, holder, this.L.simpleValue(dim)) : rtCall(fn, holder);
			}
			case 'varptr': {
				const a = arg(0);
				return a ? rtCall('varPtr', this.args.reference(a)) : rtCall('raise', lit(449));
			}
			case 'strptr': {
				const a = arg(0);
				return a ? rtCall('strPtr', this.L.stringValue(a)) : rtCall('raise', lit(449));
			}
			case 'objptr': {
				const a = arg(0);
				if (!a) return rtCall('raise', lit(449));
				const slot = this.interfaceSlot(a);
				return rtCall('objPtr', this.L.value(a), ...(slot ? [lit(slot)] : []));
			}
			case 'load':
			case 'unload': {
				const a = arg(0);
				if (!a) return rtCall('raise', lit(449));
				return rtCall(entry.name === 'Load' ? 'load' : 'unload', this.L.value(a));
			}
			case 'erl':
				return rtCall('vLng', this.L.ctx.flat ? ERL_AT_ERROR : lit(0));
			case 'error':
			case 'error$': {
				const n = arg(0);
				const fn = prop(rt('B'), libraryKey('error'));
				return n ? call(fn, this.L.simpleValue(n)) : call(fn);
			}
			default:
				return rtCall('raise', lit(445));
		}
	}

	/** `a(i, j)` on an array: the element Value (coerced to the element type when stored). */
	private element(
		target: Expression,
		args: readonly Argument[],
		elementType: Lowered['type'],
	): Lowered {
		const arr = this.arrayOf(target);
		const vt = elementType.kind === 'array' ? 12 : storageVtOf(elementType);
		const create = this.newElement(target, elementType);
		if (create) {
			// `Dim a(n) As New C`: an element read while Nothing gets a new object first.
			const read = rtCall('autoEl', arr, this.args.indices(args), create);
			return { expr: this.L.settle(read), repr: { kind: 'value', vt }, type: elementType };
		}
		const b = this.L.ctx.bound.binding(target);
		// A variable declared As New may stand behind an element of a ParamArray.
		const waits =
			b?.kind === 'param' && b.symbol.paramArray && this.L.ctx.program.analysis.lazyWaits;
		if (!waits && target.kind !== 'Name') {
			const given = args.map((a) => a.value);
			// The array of a record is found once its indexes have run.
			if (objectLast(this.L, given))
				return {
					expr: evaluatedFirst(this.L, this.args.indices(args), (at) => method(arr, 'get', at)),
					repr: { kind: 'value', vt },
					type: elementType,
				};
		}
		return {
			expr: waits
				? this.L.settle(rtCall('elN', arr, this.args.indices(args)))
				: method(arr, 'get', this.args.indices(args)),
			repr: { kind: 'value', vt },
			type: elementType,
		};
	}

	/** What makes the object of an element of `target`, when it is an array declared As New. */
	newElement(target: Expression, elementType: Lowered['type']): JsExpr | undefined {
		const b = this.L.ctx.bound.binding(target);
		const isNew =
			b?.kind === 'udtField'
				? b.field.isNew
				: (b?.kind === 'variable' || b?.kind === 'implicit') && b.symbol.isNew;
		return isNew && elementType.kind === 'object'
			? arrow([], createObject(this.L.ctx.program, elementType))
			: undefined;
	}

	/** `obj.Member(args)` on an object only known at run time. */
	private member(target: Expression, name: string, args: readonly Argument[], use: Use): Lowered {
		const b = this.L.ctx.bound.binding(target);
		const object =
			b?.kind === 'errMember'
				? rt('errObj')
				: target.kind === 'MemberAccess'
					? this.L.exprs.names.object(target)
					: null;
		if (!object) return this.dynamic(target, args, use);
		// `score.Items(1)`, a variable of the class: its value is read first, then indexed.
		if (args.length > 0 && use !== 'statement' && this.isField(target)) {
			const { values, named } = this.args.late(args);
			const given = args.map((a) => a.value);
			if (!named && objectLast(this.L, given)) {
				const held = this.L.coerce.toValue(this.L.expr(target));
				return variant(
					evaluatedFirst(this.L, values, (t) => this.L.settle(rtCall('idx', held, t))),
				);
			}
			return this.item(this.L.coerce.toValue(this.L.expr(target)), args, values, named);
		}
		const fn = use === 'statement' ? 'mcall' : 'mget';
		const key = lit(this.L.memberName(target, name));
		if (
			b?.kind === 'member' &&
			b.objectType.kind === 'object' &&
			b.objectType.classModule &&
			args.some((a) => a.name)
		) {
			const iface = this.L.ctx.bound.module(b.objectType.classModule);
			const proc = iface?.groups.get(name.toLowerCase())?.reader;
			const slots = proc && this.args.forInterface(proc, args);
			if (slots) {
				const lent = this.on(
					object,
					args.map((a) => a.value),
					use,
				);
				return variant(this.L.held.returned(lent, this.L.settle(rtCall(fn, lent, key, slots))));
			}
		}
		const given = args.map((a) => a.value);
		if (b?.kind !== 'errMember' && !args.some((a) => a.name) && objectLast(this.L, given)) {
			const owner = target.kind === 'MemberAccess' ? target.object : null;
			const { values } = this.args.late(args, true, owner);
			return variant(
				evaluatedFirst(this.L, values, (t) =>
					this.L.settle(rtCall(fn, foundLast(this.L, object, t), key, t)),
				),
			);
		}
		const { values, named } = this.args.late(args, true);
		const on = b?.kind === 'errMember' ? object : this.on(object, given, use);
		const callExpr = named ? rtCall(fn, on, key, values, named) : rtCall(fn, on, key, values);
		if (b?.kind === 'errMember' && args.length === 0) return variant(callExpr);
		return variant(this.L.held.returned(on, this.L.settle(callExpr)));
	}

	/** Whether `object.Member` is a variable of a class of the project, by the type of `object`. */
	isField(e: Expression): boolean {
		return this.field(e) !== undefined;
	}

	/** The variable of a class of the project that `object.Member` names. */
	field(e: Expression): VariableSymbol | undefined {
		if (e.kind !== 'MemberAccess') return undefined;
		const { bound } = this.L.ctx;
		const receiver = e.object ?? bound.withBlock(e)?.statement.object;
		const type = receiver && this.L.typeOf(receiver);
		const module = type?.kind === 'object' && type.classModule && bound.module(type.classModule);
		const name = e.member.name.toLowerCase();
		if (!module) return undefined;
		return module.variables.find((v) => v.isPublic && v.name.toLowerCase() === name);
	}

	/** A Variant indexed or called, or a name the host resolves at run time. */
	private dynamic(target: Expression, args: readonly Argument[], use: Use): Lowered {
		const b = this.L.ctx.bound.binding(target);
		if (b?.kind === 'dynamic') {
			const { values, named } = this.args.late(args);
			const items = values.k === 'array' ? values.items : [];
			const read = this.L.exprs.names.dynamic(b, items, use === 'statement', named);
			return variant(this.L.settle(read));
		}
		const v = this.L.value(target);
		const { values, named } = this.args.late(args);
		if (this.args.baseLast(target, args))
			return variant(evaluatedFirst(this.L, values, (t) => this.L.settle(rtCall('idx', v, t))));
		if (args.length === 0) {
			return variant(
				use === 'statement'
					? this.L.settle(rtCall('mcall', v, lit(''), values))
					: this.L.settle(rtCall('dv', v)),
			);
		}
		return this.item(v, args, values, named);
	}
}
