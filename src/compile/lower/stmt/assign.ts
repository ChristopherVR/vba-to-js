// Let and Set assignments ([MS-VBAL] 5.4.3.8, 5.4.3.9): to a variable's place, an array element,
// a UDT field, a property of a compiled class or module (property-store.ts), a late-bound member,
// or a name only the host knows.
import type { Argument, AssignmentStatement, Expression } from 'vba-interpreter/lang';
import {
	basicAssignment,
	isVariant,
	VARIANT,
	type Binding,
	type LibraryFunction,
	type StaticType,
} from 'vba-interpreter/semantic';
import { libraryKey } from '../../abi/library-key';
import { array, arrow, call, exprStmt, lit, method, prop, rt, rtCall } from '../../ir/build';
import type { JsExpr, JsStmt } from '../../ir/nodes';
import { ME } from '../context';
import type { LateArguments } from '../expr/args';
import { LowerError } from '../errors';
import { holdsObjects } from '../analysis';
import { isNumeric } from '../coerce';
import { PropertyStoreLowerer } from './property-store';
import type { Lowering } from '../lowering';
import type { Lowered } from '../repr';

export class AssignmentLowerer {
	private readonly props: PropertyStoreLowerer;

	constructor(private readonly L: Lowering) {
		this.props = new PropertyStoreLowerer(L);
	}

	lower(s: AssignmentStatement): JsStmt[] {
		const { bound, module } = this.L.ctx;
		const b = bound.binding(s.target);
		const invocation = bound.invocation(s.target);
		const basic = basicAssignment(module, s, b, invocation);
		const set = s.assignment === 'Set' || basic === 'object';
		const cur = !set
			? this.L.exprs.operators.currency(s.value, this.L.typeOf(s.target))
			: undefined;
		const rhs = cur ?? this.L.expr(s.value);
		const raw = this.L.coerce.toValue(rhs);
		if (
			module.basic &&
			!s.explicitLet &&
			!set &&
			s.target.kind === 'CallOrIndex' &&
			(invocation?.kind === 'dynamic' || invocation?.kind === 'member')
		)
			return this.indexed(s.target, raw, false, true);
		// A plain Basic Variant keeps either an object or a scalar. Use the direct
		// store, skipping both Set's object check and Let's default member read.
		if (basic === 'variant' && b?.kind === 'dynamic') return [this.dynamic(b, null, raw, 'basic')];
		if (basic === 'variant') {
			// Runtime field and array stores already make their own value copy.
			const runtimeStore = b?.kind === 'udtField' || invocation?.kind === 'index';
			return this.store(
				s.target,
				rhs,
				runtimeStore ? raw : this.L.coerce.toStoredValue(rhs, 12),
				true,
			);
		}
		return this.store(
			s.target,
			rhs,
			set ? this.L.objectFor(this.L.typeOf(s.target), s.value, raw) : null,
			set,
		);
	}

	/**
	 * Stores into `target`. `setValue` is the checked object Value of a Set. A Let follows the
	 * place's rules (vba-interpreter's runtime let-member): a place declared as an object assigns
	 * its object's default member with `rhs` as it is, a Variant place keeps the object's default
	 * member read once, a typed place converts, and a Property Let or a member receives `rhs` as it
	 * is.
	 */
	store(target: Expression, rhs: Lowered, setValue: JsExpr | null, set: boolean): JsStmt[] {
		const b = this.L.ctx.bound.binding(target) ?? null;
		if (b?.kind === 'libraryFunction') return [this.librarySetter(b.entry, rhs, set)];
		const place = b ? this.L.exprs.names.place(b) : null;
		if (place && (target.kind === 'Name' || target.kind === 'MemberAccess')) {
			if (set) return [place.write(setValue as JsExpr), ...this.connect(b, place.read())];
			if (place.type.kind === 'object') {
				// `x = 5` on an object variable assigns its object's default member (an As New
				// variable's object is created first).
				return [this.letDefault(this.L.value(target), rhs)];
			}
			if (place.type.kind === 'udt') {
				// A UDT variable is storage: the fields are copied in, the record keeps its identity.
				return [exprStmt(rtCall('udtInto', place.read(), this.letValue(rhs)))];
			}
			if (place.repr.kind === 'array') {
				const vt = lit(place.repr.elemVt);
				// The destination determines whether replacement is permitted.
				return [place.write(rtCall('assignArr', vt, this.letValue(rhs), place.read()))];
			}
			const scalar = place.type.kind === 'scalar' ? place.type : null;
			if (scalar?.fixedLength) {
				const n = this.L.raw(scalar.fixedLength, 3);
				const s = rtCall('fixLen', this.L.coerce.toRaw(this.L.scalar(rhs), 8), n);
				return [place.write(rtCall('vStr', s))];
			}
			const once = isVariant(place.type) ? this.L.letOnce(rhs) : this.L.scalar(rhs);
			return [place.write(this.L.coerce.toRepr(once, place.repr))];
		}
		// Err's members are synchronous: their value is read here, never left to a Promise.
		const value =
			setValue ?? (b?.kind === 'errMember' ? this.letValue(rhs) : this.L.coerce.toValue(rhs));
		switch (target.kind) {
			case 'CallOrIndex':
				return this.indexed(target, value, set, false, rhs.type);
			case 'MemberAccess':
				return this.member(target, b, value, set);
			case 'DictionaryAccess': {
				// `obj!key = value` stores through the default member with the key as a String.
				const key = array([rtCall('vStr', lit(target.key.name))]);
				const object = this.L.exprs.names.object(target);
				return [
					exprStmt(this.L.settle(rtCall(set ? 'mset' : 'mlet', object, lit(''), key, value))),
				];
			}
			case 'Name':
				return this.named(target, b, value, set);
			case 'Me': {
				// `Me = x` assigns the instance's default member.
				const me = this.L.value(target);
				return [exprStmt(this.L.settle(rtCall('mlet', me, lit(''), array([]), value)))];
			}
			default:
				throw new LowerError('This expression cannot be assigned to', target.span);
		}
	}

	/** After `Set x = obj` on a WithEvents variable: connect obj's events to x's handlers. */
	private connect(b: Binding | null, value: JsExpr): JsStmt[] {
		if (b?.kind !== 'variable' || !b.symbol.withEvents) return [];
		const slot = this.L.ctx.program.eventSlots.get(b.symbol);
		if (!slot) return [];
		const target = slot.field ? prop(prop(ME, 'f'), slot.field) : (slot.id as JsExpr);
		const self = this.L.ctx.module.hasMe ? ME : lit(null);
		return [exprStmt(method(target, 'bind', value, slot.handlers, self))];
	}

	/**
	 * A Let's right side as a Value, objects replaced by their default value. Not copied: it goes to
	 * a runtime store (`udtInto`, `assignArr`), and runtime stores copy.
	 */
	private letValue(rhs: Lowered): JsExpr {
		return this.L.coerce.toValue(this.L.scalar(rhs));
	}

	/**
	 * What a Let stores in an element or field that is not an object: a Variant keeps the right
	 * side's default member read once, a typed one its simple value (read here, where a default
	 * member that answers later is awaited).
	 */
	private stored(value: JsExpr, type: StaticType): JsExpr {
		const l: Lowered = { expr: value, repr: { kind: 'value', vt: 12 }, type: VARIANT };
		return this.L.coerce.toValue(isVariant(type) ? this.L.letOnce(l) : this.L.scalar(l));
	}

	/**
	 * What a Let of an array element evaluates before the subscripts: the right side converted to
	 * the element's type (an object element takes the value as it is).
	 */
	private converted(value: JsExpr, element: StaticType, from: StaticType): JsExpr {
		if (element.kind === 'object') return value;
		const v = this.stored(value, element);
		if (element.kind !== 'scalar' || element.fixedLength) return v;
		return from.kind === 'scalar' && from.vt === element.vt
			? v
			: rtCall(
					'letAs',
					lit(element.vt),
					v,
					...(element.vt === 7 && isNumeric(from) ? [lit(true)] : []),
				);
	}

	/** `Date = d`, `Time = t`, `Calendar = c`: the assignable names of VBA's library. */
	private librarySetter(entry: LibraryFunction, rhs: Lowered, set: boolean): JsStmt {
		if (set || !entry.setter) return exprStmt(rtCall('raise', lit(5)));
		return exprStmt(call(prop(rt('B'), libraryKey(entry.setter)), this.letValue(rhs)));
	}

	/** `$.ldef(object, value)`: a Let to a place declared as an object. */
	private letDefault(object: JsExpr, value: Lowered | JsExpr): JsStmt {
		const v = 'expr' in value ? this.L.coerce.toValue(value) : value;
		return exprStmt(this.L.settle(rtCall('ldef', object, v)));
	}

	private indexed(
		target: Extract<Expression, { kind: 'CallOrIndex' }>,
		value: JsExpr,
		set: boolean,
		basic = false,
		from: StaticType = VARIANT,
	): JsStmt[] {
		const inv = this.L.calls.invocation(target);
		switch (inv.kind) {
			case 'index': {
				// A declared array evaluates the right side before the indexes (a Variant holding an
				// array, the `dynamic` case, evaluates the indexes first).
				const element = this.L.typeOf(target);
				const t = this.props.hoist(set ? value : this.converted(value, element, from));
				if (set) {
					const store = method(
						this.L.calls.arrayOf(target.target),
						'set',
						this.L.calls.args.indices(target.args),
						t.ref,
					);
					return [...t.pre, exprStmt(store)];
				}
				// An element of an object array (As New ones created first) assigns its object's
				// default member; any other element stores the right side's Let value.
				if (element.kind === 'object')
					return [...t.pre, this.letDefault(this.L.value(target), t.ref)];
				const arr = this.L.calls.arrayOf(target.target);
				const at = this.L.calls.args.indices(target.args);
				// A record element is storage, as a record variable is.
				const store =
					element.kind === 'udt'
						? rtCall('udtInto', method(arr, 'get', at), t.ref)
						: method(arr, 'set', at, t.ref);
				return [...t.pre, exprStmt(store)];
			}
			case 'call':
				return this.call(target, target.target, target.args, value, set);
			case 'member': {
				const tb = this.L.ctx.bound.binding(target.target);
				if (tb?.kind === 'dynamic') {
					return [
						this.dynamic(
							tb,
							this.L.calls.args.late(target.args),
							value,
							set ? 'set' : 'let',
							basic,
						),
					];
				}
				const object = this.props.object(target.target);
				const contract =
					tb?.kind === 'member' && tb.objectType.kind === 'object' && tb.objectType.classModule
						? this.L.ctx.bound
								.module(tb.objectType.classModule)
								?.groups.get(inv.name.toLowerCase())
								?.forAccess(set ? 'set' : 'let')
						: undefined;
				const slots = contract && this.L.calls.args.forInterface(contract, target.args);
				const { values, named } = slots
					? { values: slots, named: null }
					: this.L.calls.args.late(target.args, true);
				// The runtime accepts the optional name map last, but all index arguments
				// must be evaluated before the right-hand side.
				const receiver = named ? this.props.hoist(object) : { pre: [], ref: object };
				const indices = named ? this.props.hoist(values) : { pre: [], ref: values };
				const map = named ? this.props.hoist(named) : null;
				return [
					...receiver.pre,
					...indices.pre,
					...(map?.pre ?? []),
					exprStmt(
						this.L.settle(
							rtCall(
								set ? 'mset' : 'mlet',
								receiver.ref,
								lit(this.L.memberName(target.target, inv.name)),
								indices.ref,
								value,
								...(map ? [map.ref] : []),
							),
						),
					),
				];
			}
			case 'dynamic': {
				// `a() = b` assigns the whole array.
				if (inv.whole)
					return this.store(
						target.target,
						{ expr: value, repr: { kind: 'value', vt: 12 }, type: from },
						null,
						set,
					);
				const b = this.L.ctx.bound.binding(target.target);
				const args = this.L.calls.args.late(target.args);
				if (b?.kind === 'dynamic' && !basic)
					return [this.dynamic(b, args, value, set ? 'set' : 'let')];
				return this.item(this.L.value(target.target), args, value, set, basic);
			}
			default:
				throw new LowerError('This call cannot be assigned to', target.span);
		}
	}

	/**
	 * `P(args) = value` for a procedure: its Property Let or Set. Without one, the value goes to
	 * the default member, or the element, of what a call returns.
	 */
	private call(
		node: Expression,
		target: Expression,
		args: readonly Argument[],
		value: JsExpr,
		set: boolean,
	): JsStmt[] {
		const inv = this.L.calls.invocation(node);
		if (inv.kind !== 'call') throw new LowerError('This call cannot be assigned to', node.span);
		if (inv.throughResult) {
			const result = this.L.coerce.toValue(this.L.calls.value(node, target, args));
			return [exprStmt(this.L.settle(rtCall('ldefR', result, value)))];
		}
		if (!inv.indexResult) return this.props.store(target, inv.group, inv.site, value, set);
		const base = this.L.coerce.toValue(this.L.calls.result(target, inv.group));
		return this.item(base, this.L.calls.args.late(args), value, set, false);
	}

	/** `v(args) = value` decided at run time: an array element or a default member. */
	private item(
		v: JsExpr,
		{ values, named }: LateArguments,
		value: JsExpr,
		set: boolean,
		basic: boolean,
	): JsStmt[] {
		const names = named ? [named] : [];
		const store = set
			? rtCall('idxSet', v, values, value, ...names)
			: rtCall('idxLet', v, values, value, ...(basic || named ? [lit(basic)] : []), ...names);
		return [exprStmt(this.L.settle(store))];
	}

	private member(
		target: Extract<Expression, { kind: 'MemberAccess' }>,
		b: Binding | null,
		value: JsExpr,
		set: boolean,
	): JsStmt[] {
		switch (b?.kind) {
			case 'udtField': {
				if (!set && b.field.type.kind === 'object' && !b.field.bounds)
					return [this.letDefault(this.L.value(target), value)];
				const v = set ? value : this.stored(value, b.field.type);
				// A UDT field does not count references: an object stored there is never terminated.
				const kept =
					this.L.ctx.program.lifetimes && holdsObjects(b.field.type) ? rtCall('esc', v) : v;
				const udt = prop(this.L.exprs.names.object(target), 'v');
				return [exprStmt(method(udt, 'set', lit(b.field.name), kept))];
			}
			case 'procedure':
				return this.call(target, target, [], value, set);
			case 'member':
			case 'errMember': {
				const object = b.kind === 'errMember' ? rt('errObj') : this.L.exprs.names.object(target);
				const store = rtCall(
					set ? 'mset' : 'mlet',
					object,
					lit(this.L.memberName(target, b.name)),
					array([]),
					value,
				);
				return [exprStmt(b.kind === 'errMember' ? store : this.L.settle(store))];
			}
			default:
				return this.named(target, b, value, set);
		}
	}

	private named(target: Expression, b: Binding | null, value: JsExpr, set: boolean): JsStmt[] {
		if (b?.kind === 'procedure') return this.call(target, target, [], value, set);
		if (b?.kind === 'dynamic') return [this.dynamic(b, null, value, set ? 'set' : 'let')];
		throw new LowerError(`Cannot assign to ${b?.kind ?? 'this name'}`, target.span);
	}

	private dynamic(
		b: Extract<Binding, { kind: 'dynamic' }>,
		args: LateArguments | null,
		value: JsExpr,
		access: 'let' | 'set' | 'basic',
		basicIndex = false,
	): JsStmt {
		const me = b.document && this.L.ctx.module.hasMe ? ME : lit(null);
		let fallback: JsExpr = lit(null);
		if (b.fallback) {
			const place = this.L.places.variable(b.fallback);
			const v = this.L.ctx.temp('v');
			if (args) {
				const indices = this.L.ctx.temp('indices');
				const names = this.L.ctx.temp('names');
				const held = place.read();
				fallback = arrow(
					[v, indices, names],
					access === 'set'
						? rtCall('idxSet', held, indices, v, names)
						: rtCall('idxLet', held, indices, v, lit(basicIndex), names),
				);
			} else {
				const stored = this.L.coerce.toRepr(
					{ expr: v, repr: { kind: 'value', vt: 12 }, type: b.fallback.type },
					place.repr,
				);
				fallback = arrow([v], [place.write(stored)]);
			}
		}
		return exprStmt(
			this.L.settle(
				rtCall(
					'dynLet',
					me,
					lit(b.name),
					args?.values ?? array([]),
					value,
					fallback,
					lit(access),
					...(args?.named ? [args.named] : []),
				),
			),
		);
	}
}
