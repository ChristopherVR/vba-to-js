// Facts about the whole project the translation of one module needs:
// - which ByRef parameters a procedure writes (they arrive as `Ref<T>`; the rest are values);
// - which locals are passed to such a parameter (they become `Ref` cells, so the callee's writes
//   reach them);
// - which module variables another module assigns (their module adds a `let_` setter, since an
//   imported binding cannot be assigned);
// - which event parameters a handler writes (`Cancel = True`): every handler of the event then
//   takes a `Ref`, and RaiseEvent passes one.
import type {
	Argument,
	AssignmentStatement,
	Expression,
	MemberAccess,
	Statement,
} from 'vba-interpreter/lang';
import { forEachChild } from 'vba-interpreter/lang';
import {
	DoubleConstants,
	forEachStatement,
	type Binding,
	type BoundModule,
	type BoundProcedure,
	type BoundProgram,
	type EventSymbol,
	type ParamSymbol,
	type PropertyGroup,
	type StaticType,
	type VariableSymbol,
} from 'vba-interpreter/semantic';
import { Effects } from './effects';
import { eventRefs, handlers } from './event-facts';
import { MemberNames } from './member-names';
import { AddressFacts } from './address-facts';
import { implementedBy } from './members';
import { countingProcedures, terminates } from './lifetime';
import { isUserForms, listsForms } from './user-forms';
import { LateCalls } from './late-calls';
import { ArrayRanks } from './array-ranks';
import { NullText } from './null-facts';
import { defaultMemberType } from './operand-value';
import { restsUsedAsValues } from './rest-arrays';
import { refinedType } from './typing';
import { isByteArray } from './types';
import { lentElements, lockedStores } from './loop-locks';
import { aliasedParams, changedArguments, inheritsErr, usesCollections } from './run-facts';
import { rewritten } from './stable';
import { givenTwice } from './given-twice';

/**
 * Whether a ByRef parameter is written in its own body in a way the caller must see: assigned,
 * a For counter, the target of Mid/LSet/RSet, or (a Variant) given a new array by ReDim. Writing
 * an element or a field needs no `Ref`: arrays and records are shared objects.
 */
function writesItself(p: ParamSymbol): boolean {
	if (p.passing !== 'ByRef' || p.paramArray) return false;
	const u = p.usage;
	if (u.letWritten || u.setWritten) return true;
	if (p.type.kind === 'array' || p.type.kind === 'udt') return false;
	return u.forCounter || u.stringStatement || (u.redimmed && p.type.kind === 'variant');
}

const isSingle = (t: StaticType): boolean => t.kind === 'scalar' && t.name === 'Single';

export class ProgramFacts {
	readonly doubles = new DoubleConstants();
	/** What running a call can do to the rest of its statement. */
	readonly effects: Effects;
	readonly terminators: boolean;
	private readonly listsForms: boolean;
	/** The procedures that count object references. */
	readonly counting: ReadonlySet<BoundProcedure>;
	/** A binary string can cross procedure and module boundaries as a String. */
	usesByteStrings = false;
	/** A Variant is given an array of a declared element type, which a ReDim of it keeps. */
	usesTypedVariantArrays = false;
	/** Elements of an array in a Variant that is locked while the rest of their call runs. */
	readonly lentValues: ReadonlySet<Expression>;
	/** ByRef parameters given an element of an array that gets another value meanwhile. */
	readonly lentParams: ReadonlySet<ParamSymbol>;
	/** Whether the program makes a Collection. */
	readonly usesCollections: boolean;
	/** An element of the array a Variant holds is given an object with Set. */
	setsElements = false;
	/** A Single is declared, written or converted to somewhere, so a Variant may hold one. */
	usesSingles = false;
	/** The program asks for the type of a value (`TypeName`, `VarType`). */
	namesTypes = false;
	readonly refParams = new Set<ParamSymbol>();
	/** ParamArrays whose elements the procedure writes: the caller's variables change. */
	readonly writtenRests = new Set<ParamSymbol>();
	/** ParamArrays their procedure makes a VBA array of: the written ones and those used as values. */
	readonly arrayRests: Set<ParamSymbol>;
	readonly late: LateCalls;
	/** References to Variant storage whose indexed elements are explicitly assigned. */
	readonly indexedVariantRefs = new Set<ParamSymbol>();
	readonly cells = new Set<VariableSymbol>();
	/** Bare names that may refer to writable host properties or to implicit Basic locals. */
	readonly basicLocals = new Set<VariableSymbol>();
	readonly sharedWrites = new Set<VariableSymbol>();
	/** The parameters of each event that are passed as a `Ref`, by index. */
	readonly eventRefs: ReadonlyMap<EventSymbol, ReadonlySet<number>>;

	/** The storage VarPtr and StrPtr ask the address of. */
	readonly addresses: AddressFacts;
	/** The procedures that may start with an error in Err, which their On Error clears. */
	readonly inheritsErr: ReadonlySet<BoundProcedure>;
	/** The stores into a variable whose array a For Each may be walking. */
	readonly lockedStores: ReturnType<typeof lockedStores>;
	/** A With block over a field that is a record, which a store into the field must not replace. */
	recordPlaces = false;
	/** The String places that tell the null string from "". */
	readonly nullText: NullText;
	/** How many dimensions the arrays have. */
	readonly ranks: ArrayRanks;

	/** ByRef parameters passed on to a ByRef parameter of another call: [outer, inner]. */
	private readonly forwards: [ParamSymbol, ParamSymbol][] = [];
	private readonly interfaces = new Set<BoundModule>();
	/** The parameters of a handler of each event. */
	private readonly eventParams = new Map<EventSymbol, readonly ParamSymbol[]>();
	readonly names: MemberNames;

	constructor(private readonly bound: BoundProgram) {
		this.names = new MemberNames(bound);
		this.effects = new Effects(bound);
		this.late = new LateCalls(bound);
		this.listsForms = listsForms(bound);
		this.usesCollections = usesCollections(bound);
		// A form leaves `UserForms` with its last reference.
		this.terminators = this.listsForms || bound.modules.some(terminates);
		this.counting = this.terminators ? countingProcedures(bound) : new Set();
		for (const module of bound.modules)
			for (const iface of module.implements) this.interfaces.add(iface);
		this.addresses = new AddressFacts(bound);
		this.recordPlaces = this.addresses.uses;
		for (const p of this.addresses.refParams) this.refParams.add(p);
		for (const p of aliasedParams(bound)) this.refParams.add(p);
		for (const p of givenTwice(bound)) this.refParams.add(p);
		this.inheritsErr = inheritsErr(bound);
		const lent = lentElements(bound);
		this.lockedStores = new Set([...lockedStores(bound), ...lent.stores]);
		for (const p of lent.params) this.refParams.add(p);
		this.lentValues = lent.values;
		this.lentParams = lent.params;
		for (const local of this.addresses.cells) this.cells.add(local);
		for (const proc of bound.procedures()) {
			for (const p of proc.params) if (writesItself(p)) this.refParams.add(p);
			this.late.register(proc);
			this.linkImplementation(proc);
		}
		this.forwards.push(...changedArguments(bound));
		const handling = handlers(bound);
		for (const [event, proc] of handling) {
			// A parameter that one handler of an event writes is written for all of them.
			const known = this.eventParams.get(event);
			if (!known) this.eventParams.set(event, proc.params);
			else
				proc.params.forEach((p, i) => {
					const same = known[i];
					if (same) this.forwards.push([p, same], [same, p]);
				});
		}
		for (const proc of bound.procedures()) this.scan(proc, true);
		// A parameter passed on to a written ByRef parameter is written too (to a fixed point).
		for (let changed = true; changed;) {
			changed = false;
			for (const [outer, inner] of this.forwards) {
				if (
					this.written(inner) &&
					!this.written(outer) &&
					(outer.passing === 'ByRef' || outer.paramArray)
				) {
					(outer.paramArray ? this.writtenRests : this.refParams).add(outer);
					changed = true;
				}
			}
		}
		this.arrayRests = new Set([...this.writtenRests, ...restsUsedAsValues(bound)]);
		this.eventRefs = eventRefs(handling, this.refParams);
		for (const proc of bound.procedures()) this.scan(proc, false);
		this.ranks = new ArrayRanks(bound);
		this.nullText = new NullText(bound, this.addresses.texts, this.basicLocals, this.late);
	}

	/** The caller passes its variable, not its value, to `p`. */
	private written(p: ParamSymbol): boolean {
		return this.refParams.has(p) || this.writtenRests.has(p);
	}

	/** A read-only, undeclared name still resolves directly on the host. */
	/** Whether a name is the collection `UserForms` of a project with form modules. */
	isUserForms(b: Binding | null | undefined): boolean {
		return this.listsForms && isUserForms(b);
	}

	usesFallback(local: VariableSymbol | null): local is VariableSymbol {
		return !!local && (local.usage.written || this.basicLocals.has(local));
	}

	/** All implementations and the declaration need the same writable ByRef positions. */
	private linkImplementation(proc: BoundProcedure): void {
		const iface = implementedBy(proc.module, proc.name);
		if (!iface) return;
		const group = iface.groups.get(proc.name.slice(iface.name.length + 1).toLowerCase());
		const signature =
			proc.kind === 'PropertySet'
				? group?.set
				: proc.kind === 'PropertyLet'
					? group?.let
					: group?.reader;
		if (!signature) return;
		proc.params.forEach((param, i) => {
			const declared = signature.params[i];
			if (declared && param.passing === 'ByRef' && declared.passing === 'ByRef')
				this.forwards.push([param, declared], [declared, param]);
		});
	}

	/** The binder keeps calls of interfaces and forms dynamic. The receiver still declares a signature. */
	interfaceGroup(e: MemberAccess): PropertyGroup | undefined {
		const receiver = e.object ?? this.bound.withBlock(e)?.statement.object;
		const type = receiver && refinedType(this.bound, receiver);
		if (type?.kind !== 'object' || !type.classModule) return undefined;
		const iface = this.bound.module(type.classModule);
		if (!iface || !(this.interfaces.has(iface) || iface.kind === 'form')) return undefined;
		return iface.groups.get(e.member.name.toLowerCase());
	}

	/** The event a RaiseEvent statement raises. */
	eventOf(module: BoundModule, name: string): EventSymbol | undefined {
		return module.events.find((e) => e.name.toLowerCase() === name.toLowerCase());
	}

	/** First pass: records forwarded parameters; second pass: marks cells and shared writes. */
	private scan(proc: BoundProcedure, first: boolean): void {
		const visitExpr = (e: Expression): void => {
			if (first && !this.usesByteStrings && isByteArray(this.bound.typeOf(e)))
				this.usesByteStrings = true;
			if (first && !this.usesSingles) this.usesSingles = isSingle(this.bound.typeOf(e));
			// (`Name a As b`, a statement inside a block, is a node of that kind too.)
			if (first && e.kind === 'Name' && 'name' in e)
				this.namesTypes ||= /^(typename|vartype)$/i.test(e.name.name);
			if (first && e.kind === 'MemberAccess') {
				const b = this.bound.binding(e);
				if (b?.kind === 'member' && !this.interfaceGroup(e)) {
					this.late.name(b.name);
					if (!this.ofProjectClass(e)) this.late.read(b.name);
				}
			}
			if (first && e.kind === 'Binary') this.readsDefaults(e.left, e.right);
			if (first && e.kind === 'Unary') this.readsDefaults(e.operand);
			if (e.kind === 'CallOrIndex') this.site(e, first, proc.module);
			forEachChild(e, visitExpr as never);
		};
		forEachStatement(proc.declaration.body, (s: Statement) => {
			if (s.kind === 'Call') this.site(s, first, proc.module);
			if (s.kind === 'With' && s.object.kind === 'MemberAccess')
				this.recordPlaces ||= this.bound.typeOf(s.object).kind === 'udt';
			if (s.kind === 'RaiseEvent') this.raise(proc, s, first);
			if (s.kind === 'Assignment' && first) {
				this.setsElements ||=
					s.assignment === 'Set' && this.bound.invocation(s.target)?.kind === 'dynamic';
				const value = this.bound.typeOf(s.value);
				if (
					value.kind === 'array' &&
					value.element.kind !== 'variant' &&
					this.bound.typeOf(s.target).kind === 'variant'
				)
					this.usesTypedVariantArrays = true;
			}
			for (const target of first ? [] : rewritten(s)) {
				this.shared(target, proc.module);
				const b = target.kind === 'Name' ? this.bound.binding(target) : undefined;
				if (b?.kind === 'dynamic') this.basicLocal(b.fallback);
			}
			if (s.kind === 'ReDim' && first)
				this.usesTypedVariantArrays ||= s.clauses.some(
					(c) => c.asClause !== null && this.bound.typeOf(c.target).kind === 'variant',
				);
			if (s.kind === 'Assignment') {
				if (first) {
					this.late.assignment(s.target, s.assignment === 'Set' ? 'set' : 'let');
					this.lateStore(s.target);
				}
				this.storeSite(s, first, proc.module);
				if (first) this.indexedVariantAssignment(s.target);
				else this.assignment(proc, s.target);
			}
			forEachChild(s, visitExpr as never);
		});
	}

	/** An operator needs the type of the number a default member gives. */
	private readsDefaults(...operands: readonly Expression[]): void {
		for (const e of operands) {
			const member = defaultMemberType(this.bound, e);
			if (member) this.late.read(member.name);
		}
	}

	/** Marks the locals a call passes to written ByRef parameters. */
	private site(node: Expression | Statement, first: boolean, module: BoundModule): void {
		const inv = this.bound.invocation(node);
		if (
			first &&
			inv?.kind === 'library' &&
			/^(ChrB|InputB|LeftB|MidB|RightB|StrConv)\$?$/i.test(inv.entry.name)
		)
			this.usesByteStrings = true;
		const lent = (place: Expression, param: ParamSymbol): boolean => {
			// A variable of another type is an error, which only a reference to it shows.
			if (first && this.isOtherType(place, param)) this.refParams.add(param);
			this.byRef(place, param, first, module);
			return !first && this.written(param);
		};
		if (inv?.kind === 'library' && inv.entry.name === 'CallByName') {
			const args = node.kind === 'Call' || node.kind === 'CallOrIndex' ? node.args : [];
			if (first) this.byName(args);
			const name = args[1]?.value;
			const known = name?.kind === 'StringLiteral' ? name.value : undefined;
			if (!module.basic) this.late.byName(known, args.slice(3), lent);
		}
		if (inv?.kind === 'member' && (node.kind === 'Call' || node.kind === 'CallOrIndex')) {
			const target = node.kind === 'Call' ? node.callee : node.target;
			if (target.kind !== 'MemberAccess') return;
			this.late.visit(
				inv.name,
				node.kind === 'CallOrIndex' ? node : undefined,
				node.args,
				this.interfaceGroup(target),
				lent,
			);
			return;
		}
		if (inv?.kind !== 'call') return;
		const callee = inv.group.forAccess('call') ?? inv.group.forAccess('get');
		if (!callee) return;
		inv.site.params.forEach((arg, i) => {
			const param = callee.params[i];
			if (!arg || !param || arg.passing !== 'ref' || !arg.expression) return;
			this.byRef(arg.expression, param, first, module);
		});
		const last = callee.params.at(-1);
		if (!last?.paramArray) return;
		for (const e of inv.site.rest) {
			const place = e && this.late.argumentPlace(e);
			if (place) this.byRef(place, last, first, module);
		}
	}

	private isOtherType(place: Expression, { type }: ParamSymbol): boolean {
		const given = this.bound.typeOf(place);
		if (type.kind === 'object') return given.kind !== 'object';
		if (type.kind !== 'scalar') return false;
		return given.kind !== 'scalar' || given.vt !== type.vt;
	}

	/** The types of the members this may store into must be known when it runs. */
	private lateStore(target: Expression): void {
		if (target.kind !== 'MemberAccess' || this.bound.binding(target)?.kind !== 'member') return;
		if (!this.ofProjectClass(target)) this.late.store(target.member.name);
	}

	/** Whether the object of `object.Member` is known to be of a class of the project. */
	private ofProjectClass(e: Extract<Expression, { kind: 'MemberAccess' }>): boolean {
		const receiver = e.object ?? this.bound.withBlock(e)?.statement.object;
		const type = receiver && refinedType(this.bound, receiver);
		return type?.kind === 'object' && !!type.classModule;
	}

	/** Whether `object.Member` is a variable of a class of the project, known when it is translated. */
	isField(e: Expression): boolean {
		if (e.kind !== 'MemberAccess') return false;
		const receiver = e.object ?? this.bound.withBlock(e)?.statement.object;
		const type = receiver && refinedType(this.bound, receiver);
		const module =
			type?.kind === 'object' && type.classModule && this.bound.module(type.classModule);
		const name = e.member.name.toLowerCase();
		return !!module && module.variables.some((v) => v.isPublic && v.name.toLowerCase() === name);
	}

	/** `CallByName o, "Name", kind`: a member of that name, or any when the name is computed. */
	private byName(args: readonly Argument[]): void {
		this.late.name();
		const [, name, kind] = args.map((a) => a.value);
		this.late.called(name?.kind === 'StringLiteral' ? name.value : undefined);
		const how = kind && this.bound.binding(kind);
		if (how?.kind === 'libraryConstant' && /^vb(Method|Get)$/i.test(how.entry.name)) return;
		this.late.store(name?.kind === 'StringLiteral' ? name.value : undefined);
	}

	/** The same for the indices of `obj.Item(i) = value`, which the setter receives. */
	private storeSite(s: AssignmentStatement, first: boolean, module: BoundModule): void {
		const inv = this.bound.invocation(s.target);
		if (inv?.kind !== 'call' || s.target.kind !== 'CallOrIndex') return;
		const setter = inv.group.forAccess(s.assignment === 'Set' ? 'set' : 'let');
		inv.site.params.forEach((arg, i) => {
			const param = setter?.params[i];
			if (arg?.passing === 'ref' && arg.expression && param)
				this.byRef(arg.expression, param, first, module);
		});
	}

	private byRef(
		expression: Expression,
		param: ParamSymbol,
		first: boolean,
		module: BoundModule,
	): void {
		if (first) {
			// An element of a ParamArray passed on stands for the caller's variable too.
			const place = expression.kind === 'CallOrIndex' ? expression.target : expression;
			const b = place.kind === 'Name' ? this.bound.binding(place) : undefined;
			if (b?.kind === 'param' && (place === expression || b.symbol.paramArray))
				this.forwards.push([b.symbol, param]);
		} else if (this.written(param)) this.passed(expression, module);
	}

	/** Marks the locals and parameters RaiseEvent passes to a `Ref` parameter of the event. */
	private raise(
		proc: BoundProcedure,
		s: Extract<Statement, { kind: 'RaiseEvent' }>,
		first: boolean,
	): void {
		const event = this.eventOf(proc.module, s.name.name);
		if (first) {
			const params = (event && this.eventParams.get(event)) ?? [];
			params.forEach((p, i) => {
				const e = s.args[i]?.value;
				if (e) this.byRef(e, p, true, proc.module);
			});
			return;
		}
		for (const i of (event && this.eventRefs.get(event)) ?? []) {
			const e = s.args[i]?.value;
			if (e) this.passed(e, proc.module);
		}
	}

	/** A variable passed to a `Ref` parameter: a local becomes a cell. */
	private passed(e: Expression, module: BoundModule): void {
		// The parameter stands for a field, also after a new value was assigned to the record.
		for (let at: Expression | null = e; at;) {
			if (this.bound.binding(at)?.kind === 'udtField') this.recordPlaces = true;
			at = at.kind === 'MemberAccess' ? at.object : at.kind === 'CallOrIndex' ? at.target : null;
		}
		if (e.kind !== 'Name' && e.kind !== 'MemberAccess') return;
		const b = this.bound.binding(e);
		if (b?.kind === 'dynamic') this.basicLocal(b.fallback);
		if (b?.kind === 'variable' || b?.kind === 'implicit') {
			if (b.symbol.scope === 'local' || b.symbol.scope === 'result') this.cells.add(b.symbol);
			if (
				b.symbol.scope === 'module' &&
				b.symbol.module.toLowerCase() !== module.name.toLowerCase()
			)
				this.sharedWrites.add(b.symbol);
		}
	}

	/** A Variant's indexed write must keep the distinction between sharing and copying an array. */
	private indexedVariantAssignment(target: Expression): void {
		if (target.kind !== 'CallOrIndex' || target.target.kind !== 'Name') return;
		const b = this.bound.binding(target.target);
		if (b?.kind === 'param' && b.symbol.paramArray) this.writtenRests.add(b.symbol);
		if (b?.kind !== 'param' || b.symbol.passing !== 'ByRef' || b.symbol.type.kind !== 'variant')
			return;
		this.indexedVariantRefs.add(b.symbol);
		this.refParams.add(b.symbol);
	}

	/** An undeclared name the module writes: a local unless the host object has it. */
	private basicLocal(local: VariableSymbol | null): void {
		if (!local) return;
		this.basicLocals.add(local);
		this.cells.add(local);
	}

	/** A variable of another module, which has to give a setter for it. */
	private shared(target: Expression, module: BoundModule): void {
		const b = this.bound.binding(target);
		if (b?.kind !== 'variable' || b.symbol.scope !== 'module') return;
		if (b.symbol.module.toLowerCase() !== module.name.toLowerCase())
			this.sharedWrites.add(b.symbol);
	}

	private assignment(proc: BoundProcedure, target: Expression): void {
		const b =
			target.kind === 'Name' || target.kind === 'MemberAccess'
				? this.bound.binding(target)
				: undefined;
		if (b?.kind === 'dynamic') this.basicLocal(b.fallback);
		this.shared(target, proc.module);
	}
}
