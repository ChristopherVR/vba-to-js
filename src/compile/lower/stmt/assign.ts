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
import { array, bin, call, exprStmt, lit, method, prop, rt, rtCall } from '../../ir/build';
import type { JsExpr, JsStmt } from '../../ir/nodes';
import { ME } from '../context';
import { LowerError } from '../errors';
import { isNumeric } from '../coerce';
import { PropertyStoreLowerer } from './property-store';
import { isDeclaredVariant } from '../../../order/declared-variant';
import { memberReachOf, ValueStoreLowerer } from './value-store';
import { callsCode, isPlain } from '../../../order/deferred';
import { isInert } from '../../../order/runs-code';
import { isStorage, seenAfter, singleSource } from '../../../order/single-store';
import { foundLast, storeKinds, objectLast } from '../expr/receiver';
import type { Lowering } from '../lowering';
import type { Lowered } from '../repr';

const isErr = (b: Binding | null | undefined): boolean =>
	b?.kind === 'libraryObject' && b.entry.name === 'Err';

export class AssignmentLowerer {
	private readonly props: PropertyStoreLowerer;
	private readonly values: ValueStoreLowerer;
	/** The right side of the assignment being lowered: what is evaluated before it may be held. */
	private source: Expression | null = null;

	constructor(private readonly L: Lowering) {
		this.props = new PropertyStoreLowerer(L);
		this.values = new ValueStoreLowerer(L);
	}

	lower(s: AssignmentStatement): JsStmt[] {
		this.source = s.value;
		const out = this.assignment(s);
		this.source = null;
		return out;
	}

	private assignment(s: AssignmentStatement): JsStmt[] {
		const { bound, module } = this.L.ctx;
		const b = bound.binding(s.target);
		const invocation = bound.invocation(s.target);
		const basic = basicAssignment(module, s, b, invocation);
		const set = s.assignment === 'Set' || basic === 'object';
		const single = set || basic ? null : this.single(s);
		if (single) return single;
		const cur = !set
			? this.L.exprs.operators.currency(s.value, this.L.typeOf(s.target))
			: undefined;
		const rhs = this.locked(s) ?? cur ?? this.L.expr(s.value);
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
		if (basic === 'variant' && b?.kind === 'dynamic')
			return [this.values.dynamic(b, null, raw, 'basic')];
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
		// An array and a record check the class themselves, once the element or field is found.
		const checks = b?.kind === 'udtField' || invocation?.kind === 'index';
		// A Property Set takes what its parameter declares, whatever a Property Get of the name gives.
		const called =
			invocation?.kind === 'call' && !invocation.throughResult && !invocation.indexResult;
		const group = b?.kind === 'procedure' ? b.group : called ? invocation.group : null;
		const taken = group?.set?.params.at(-1)?.type;
		const type = checks ? VARIANT : (taken ?? this.L.typeOf(s.target));
		// A member known only at run time is found before its value is seen to be no object, and a
		// Property Set that takes a Variant is given any value.
		const open =
			(taken && isVariant(taken)) ||
			invocation?.kind === 'member' ||
			(b?.kind === 'member' && !this.L.calls.field(s.target));
		const variant = set && !module.basic && isDeclaredVariant(bound, s.target);
		const object = open ? raw : this.L.objectFor(type, s.value, raw, variant);
		return this.store(s.target, rhs, set ? object : null, set);
	}

	/** A Double that overflows a Single is stored before the error, where that can be seen. */
	private single(s: AssignmentStatement): JsStmt[] | null {
		const { bound, module, procFacts } = this.L.ctx;
		const type = this.L.typeOf(s.target);
		if (module.basic || type.kind !== 'scalar' || type.vt !== 4) return null;
		const index = s.target.kind === 'CallOrIndex' ? s.target : null;
		if (index && bound.invocation(index)?.kind !== 'index') return null;
		const b = bound.binding(index ? index.target : s.target);
		if (!isStorage(b)) return null;
		const source = singleSource(bound, s.value);
		if (!source || !seenAfter(bound, b, procFacts?.hasOnError ?? false)) return null;
		const number =
			'value' in source
				? this.L.raw(source.value, 5)
				: bin(source.op, this.L.raw(source.left, 5), this.L.raw(source.right, 5));
		const { pre, ref } = this.props.hoist(rtCall('sgD', number));
		const narrowed: Lowered = { expr: ref, repr: { kind: 'value', vt: 4 }, type, narrowed: true };
		const store = this.store(s.target, narrowed, null, false);
		return [...pre, ...store, exprStmt(rtCall('ckSng', ref))];
	}

	/**
	 * An element of an array in a Variant, given to a Variant parameter of a property whose other
	 * arguments call something: its array is locked until the property returns.
	 */
	private locked(s: AssignmentStatement): Lowered | undefined {
		const { bound, module } = this.L.ctx;
		const { args } = this.L.calls;
		if (module.basic || s.target.kind !== 'CallOrIndex' || !args.inVariant(s.value)) return;
		const inv = bound.invocation(s.target);
		const taken =
			inv?.kind === 'call'
				? inv.group[s.assignment === 'Set' ? 'set' : 'let']?.params.at(-1)
				: undefined;
		const given = s.target.args.map((a) => a.value);
		if (!taken || !isVariant(taken.type) || !callsCode(bound, given)) return;
		const expr = rtCall('rd', args.reference(s.value, undefined, true));
		return { expr, repr: { kind: 'value', vt: 12 }, type: VARIANT };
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
				return [this.values.letDefault(this.L.value(target), rhs)];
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
			setValue ??
			(b?.kind === 'errMember' || isErr(b) ? this.letValue(rhs) : this.L.coerce.toValue(rhs));
		switch (target.kind) {
			case 'CallOrIndex':
				return this.indexed(target, value, set, false, rhs.type);
			case 'MemberAccess':
				return this.member(target, b, value, set, rhs.type);
			case 'DictionaryAccess': {
				// `obj!key = value` stores through the default member with the key as a String.
				const key = array([rtCall('vStr', lit(target.key.name))]);
				const object = this.lent(this.L.exprs.names.object(target));
				const { bound, module } = this.L.ctx;
				const reach = module.basic ? null : memberReachOf(bound, target);
				const more = reach === null ? [] : [lit(undefined), lit(reach)];
				return [
					exprStmt(
						this.L.settle(rtCall(set ? 'mset' : 'mlet', object, lit(''), key, value, ...more)),
					),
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

	/** The object of a store, held when evaluating `args` or the right side can drop it. */
	private lent(object: JsExpr, args: readonly Argument[] = []): JsExpr {
		return this.L.held.lend(object, [...args.map((a) => a.value), this.source]);
	}

	private based(value: JsExpr, args: readonly Argument[]): JsExpr {
		return this.L.held.base(
			value,
			args.map((a) => a.value),
			this.source,
		);
	}

	/** A record variable, a record in one, or a With block's: finding it runs nothing. */
	private isStored(e: Expression | null | undefined): boolean {
		const { bound, flat } = this.L.ctx;
		// A With block that a jump entered has no record: error 91, after the right side.
		if (!e) return !flat || !this.source || isInert(bound, this.source);
		const b = bound.binding(e);
		if (e.kind === 'Name')
			return b?.kind === 'variable' || b?.kind === 'param' || b?.kind === 'result';
		return e.kind === 'MemberAccess' && b?.kind === 'udtField' && this.isStored(e.object);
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
				// The default member of an object given to a Variant element is read after them.
				const reads = !set && isVariant(element) && from.kind !== 'scalar';
				const given = set || reads ? value : this.converted(value, element, from);
				const later = element.kind === 'scalar' ? [] : target.args.map((a) => a.value);
				const t = this.props.hoist(this.L.held.lend(given, later));
				// The array of a record is found once its indexes have run.
				const found =
					target.target.kind !== 'Name' &&
					(set || element.kind !== 'object') &&
					objectLast(
						this.L,
						target.args.map((a) => a.value),
					);
				const at = found
					? this.props.hoist(this.L.calls.args.indices(target.args))
					: { pre: [], ref: this.L.calls.args.indices(target.args) };
				t.pre.push(...at.pre);
				if (set) {
					const store = method(this.L.calls.arrayOf(target.target), 'set', at.ref, t.ref);
					return [...t.pre, exprStmt(store)];
				}
				// An element of an object array (As New ones created first) assigns its object's
				// default member; any other element stores the right side's Let value.
				if (element.kind === 'object')
					return [...t.pre, this.values.letDefault(this.L.value(target), t.ref)];
				const arr = this.L.calls.arrayOf(target.target);
				// A record element is storage, as a record variable is.
				const list = this.L.ctx.bound.binding(target.target);
				if (list?.kind === 'param' && list.symbol.paramArray) {
					const stored = reads ? this.stored(t.ref, element) : t.ref;
					return [...t.pre, exprStmt(this.L.settle(rtCall('wrAt', arr, at.ref, stored)))];
				}
				const store =
					element.kind === 'udt'
						? rtCall('udtInto', method(arr, 'get', at.ref), t.ref)
						: method(arr, 'set', at.ref, reads ? this.stored(t.ref, element) : t.ref);
				return [...t.pre, exprStmt(store)];
			}
			case 'call':
				return this.call(target, target.target, target.args, value, set);
			case 'member': {
				const tb = this.L.ctx.bound.binding(target.target);
				if (tb?.kind === 'dynamic') {
					return [
						this.values.dynamic(
							tb,
							this.L.calls.args.late(target.args, false, this.source),
							value,
							set ? 'set' : 'let',
							basic,
						),
					];
				}
				// A variable of the class is read, and its copy takes the value, as in Office.
				if (this.L.calls.isField(target.target)) {
					const copy = rtCall('copy', this.L.value(target.target));
					const from = this.L.calls.field(target.target)?.type ?? VARIANT;
					const sources = target.args.map((a) => a.value);
					if (!target.args.some((a) => a.name) && objectLast(this.L, [...sources, this.source])) {
						const { values } = this.L.calls.args.late(target.args, false, this.source);
						const at = this.props.hoist(values);
						const given = this.props.hoist(value);
						const args = { values: at.ref, named: null };
						return [
							...at.pre,
							...given.pre,
							...this.values.item(copy, args, given.ref, set, basic, from),
						];
					}
					const args = this.L.calls.args.late(target.args, false, this.source);
					const on = this.based(copy, target.args);
					return this.values.item(on, args, value, set, basic, from);
				}
				const called = this.props.object(target.target);
				const owner = target.target.kind === 'MemberAccess' ? target.target.object : null;
				const reach =
					target.target.kind === 'MemberAccess' && !this.L.ctx.module.basic
						? memberReachOf(this.L.ctx.bound, target.target)
						: null;
				const store = (on: JsExpr, at: JsExpr, given: JsExpr, map: JsExpr | null): JsStmt =>
					exprStmt(
						this.L.settle(
							rtCall(
								set ? 'mset' : 'mlet',
								on,
								lit(this.L.memberName(target.target, inv.name)),
								at,
								given,
								...(map ? [map] : reach === null ? [] : [lit(undefined), lit(reach)]),
							),
						),
					);
				const sources = target.args.map((a) => a.value);
				if (!target.args.some((a) => a.name) && objectLast(this.L, [...sources, this.source])) {
					const keeps = this.source !== null && callsCode(this.L.ctx.bound, [this.source]);
					const { values } = this.L.calls.args.late(target.args, true, this.source ?? owner, keeps);
					const at = this.props.hoist(values);
					const given = this.props.hoist(this.L.held.lend(value, [owner]));
					return [
						...at.pre,
						...given.pre,
						store(
							foundLast(
								this.L,
								called,
								at.ref,
								given.ref,
								storeKinds(this.L, owner, sources, this.source),
							),
							keeps ? rtCall('stand', at.ref) : at.ref,
							given.ref,
							null,
						),
					];
				}
				const object = this.lent(called, target.args);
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
					: this.L.calls.args.late(target.args, true, this.source);
				// The runtime accepts the optional name map last, but all index arguments
				// must be evaluated before the right-hand side.
				const receiver = named ? this.props.hoist(object) : { pre: [], ref: object };
				const indices = named ? this.props.hoist(values) : { pre: [], ref: values };
				const map = named ? this.props.hoist(named) : null;
				return [
					...receiver.pre,
					...indices.pre,
					...(map?.pre ?? []),
					store(receiver.ref, indices.ref, value, map?.ref ?? null),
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
				const args = this.L.calls.args.late(target.args, false, this.source);
				if (b?.kind === 'dynamic' && !basic)
					return [this.values.dynamic(b, args, value, set ? 'set' : 'let')];
				const sources = target.args.map((a) => a.value);
				if (
					!basic &&
					!target.args.some((a) => a.name) &&
					isPlain(this.L.ctx.bound, target.target) &&
					objectLast(this.L, [...sources, this.source])
				)
					return this.lastBase(target, value, set);
				const on = this.based(this.L.value(target.target), target.args);
				return this.values.item(on, args, value, set, basic, this.L.typeOf(target.target));
			}
			default:
				throw new LowerError('This call cannot be assigned to', target.span);
		}
	}

	/** `v(args) = value`: the indexes that run code, the value, the other indexes, then `v`. */
	private lastBase(
		target: Extract<Expression, { kind: 'CallOrIndex' }>,
		value: JsExpr,
		set: boolean,
	): JsStmt[] {
		const { bound } = this.L.ctx;
		const running = target.args.flatMap(({ value: e }) => (e && !isInert(bound, e) ? [e] : []));
		const { before, result } = this.L.order.after(running, () => {
			const given = this.props.hoist(value);
			const { values, named } = this.L.calls.args.late(target.args);
			const on = this.L.value(target.target);
			const from = this.L.typeOf(target.target);
			return [
				...given.pre,
				...this.values.item(on, { values, named }, given.ref, set, false, from),
			];
		});
		return [...before.map(exprStmt), ...result];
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
			const property = inv.group.method ? [] : [lit(true)];
			return [exprStmt(this.L.settle(rtCall('ldefR', result, value, ...property)))];
		}
		if (!inv.indexResult)
			return this.props.store(target, inv.group, inv.site, value, set, this.source);
		const base = this.based(this.L.coerce.toValue(this.L.calls.result(target, inv.group)), args);
		const indices = this.L.calls.args.late(args, false, this.source);
		const from = inv.group.forAccess('get')?.returnType ?? VARIANT;
		return this.values.item(base, indices, value, set, false, from);
	}

	private member(
		target: Extract<Expression, { kind: 'MemberAccess' }>,
		b: Binding | null,
		value: JsExpr,
		set: boolean,
		from: StaticType,
	): JsStmt[] {
		switch (b?.kind) {
			case 'udtField': {
				// The right side is evaluated before a record that has to be found (`r(f(x)).a = v`).
				const given = set ? value : this.converted(value, b.field.type, from);
				const { pre, ref } = this.isStored(target.object)
					? { pre: [], ref: value }
					: this.props.hoist(this.L.held.lend(given, [target.object]));
				if (!set && b.field.type.kind === 'object' && !b.field.bounds)
					return [...pre, this.values.letDefault(this.L.value(target), ref)];
				const v = set ? ref : this.stored(ref, b.field.type);
				const udt = prop(this.L.exprs.names.object(target), 'v');
				const { walkedFields } = this.L.ctx.program.analysis;
				if (walkedFields.has(b.field) && !this.L.ctx.module.basic)
					return [...pre, exprStmt(rtCall('hf', udt, lit(b.field.name), v))];
				return [...pre, exprStmt(method(udt, 'set', lit(b.field.name), v))];
			}
			case 'procedure':
				return this.call(target, target, [], value, set);
			case 'member':
			case 'errMember': {
				const object =
					b.kind === 'errMember' ? rt('errObj') : this.lent(this.L.exprs.names.object(target));
				const field = !set && b.kind === 'member' ? this.fieldType(target) : null;
				const given = field ? this.converted(value, field, from) : value;
				if (b.kind === 'member' && this.source && objectLast(this.L, [this.source])) {
					const { pre, ref } = this.props.hoist(this.L.held.lend(given, [target.object]));
					const found = this.L.exprs.names.object(target);
					const kinds = storeKinds(this.L, target.object, [], this.source);
					const on = foundLast(this.L, found, array([]), ref, kinds);
					const name = lit(this.L.memberName(target, b.name));
					const late = rtCall(set ? 'mset' : 'mlet', on, name, array([]), ref);
					return [...pre, exprStmt(this.L.settle(late))];
				}
				const store = rtCall(
					set ? 'mset' : 'mlet',
					object,
					lit(this.L.memberName(target, b.name)),
					array([]),
					given,
				);
				return [exprStmt(b.kind === 'errMember' ? store : this.L.settle(store))];
			}
			default:
				return this.named(target, b, value, set);
		}
	}

	/** The type of a variable of a class of the project, which a value converts to before the store. */
	private fieldType(target: Expression): StaticType | null {
		const type = this.L.calls.field(target)?.type;
		return type?.kind === 'scalar' && !type.fixedLength ? type : null;
	}

	private named(target: Expression, b: Binding | null, value: JsExpr, set: boolean): JsStmt[] {
		if (b?.kind === 'procedure') return this.call(target, target, [], value, set);
		if (b?.kind === 'dynamic') return [this.values.dynamic(b, null, value, set ? 'set' : 'let')];
		// `Err = 11` sets its default member.
		if (isErr(b) && !set)
			return [exprStmt(rtCall('mlet', rt('errObj'), lit('Number'), array([]), value))];
		throw new LowerError(`Cannot assign to ${b?.kind ?? 'this name'}`, target.span);
	}
}
