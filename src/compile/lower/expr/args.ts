// Arguments: to a compiled procedure in its native convention (`Signatures`), to a library
// function (Values, `undefined` when omitted) and to a late-bound member (Values, Missing when
// omitted, references for assignable arguments to project class members).
import type { Argument, Expression } from 'vba-interpreter/lang';
import type {
	BoundArgument,
	BoundProcedure,
	CallSite,
	ParamSymbol,
} from 'vba-interpreter/semantic';
import { array, arrow, assign, lit, prop, rt, rtCall } from '../../ir/build';
import type { JsExpr, JsId } from '../../ir/nodes';
import { holdsObjects } from '../analysis';
import { refersToElement } from '../held';
import type { Lowering } from '../lowering';
import type { Lowered } from '../repr';
import { callsCode, isPlain, type ListKind } from '../../../order/deferred';
import { evaluatedFirst, objectLast } from './receiver';
import { isInert } from '../../../order/runs-code';
import { SAME, type Conversion } from './conversion';

/** Late-bound arguments: the positional ones as an array, and a map of the named ones. */
export interface LateArguments {
	readonly values: JsExpr;
	readonly named: JsExpr | null;
}

export class ArgumentLowerer {
	constructor(private readonly L: Lowering) {}

	/** A ParamArray's arguments: references to the caller's variables, values otherwise. */
	rest(site: CallSite, backs?: JsId[]): Extract<JsExpr, { k: 'array' }> {
		const items = site.rest.map((e, i) => {
			if (!e || site.restPassing?.[i] !== 'ref') return this.L.restValue(e);
			const ref = this.passed(e);
			if (this.L.ctx.module.basic) return ref;
			// An element stays what it was when a later argument clears its array.
			if (refersToElement(ref) && callsCode(this.L.ctx.bound, site.rest.slice(i + 1)))
				return rtCall('keptEl', ref, this.holder(e));
			if (!backs || !this.lends(e)) return ref;
			const back = this.L.ctx.declare(this.L.ctx.temp('ref'));
			backs.push(back);
			return assign(back, rtCall('lent', ref));
		});
		return { k: 'array', items };
	}

	/** A Variant parameter given `e`, declared as a class, is a copy that the call gives back. */
	lends(e: Expression): boolean {
		const type = this.L.typeOf(e);
		return type.kind === 'object' && type.className !== null;
	}

	/**
	 * A variable of the caller for a parameter. One declared As New gets its object here, whether or
	 * not the procedure uses it.
	 */
	passed(e: Expression, objects?: boolean, locks = false): JsExpr {
		const ref = this.reference(e, objects, locks);
		if (!this.isNew(e)) return ref;
		const made = rtCall('made', ref);
		return this.L.ctx.program.analysis.lazyWaits ? this.L.settle(made) : made;
	}

	/** Whether `e` names a variable, a field or an element declared As New. */
	private isNew(e: Expression): boolean {
		const { bound } = this.L.ctx;
		if (e.kind === 'CallOrIndex')
			return (
				bound.invocation(e)?.kind === 'index' &&
				this.L.calls.newElement(e.target, this.L.typeOf(e)) !== undefined
			);
		if (e.kind !== 'Name' && e.kind !== 'MemberAccess') return false;
		const b = bound.binding(e);
		if (b?.kind === 'udtField') return b.field.isNew === true;
		return (b?.kind === 'variable' || b?.kind === 'implicit') && b.symbol.isNew;
	}

	/**
	 * An element of an array in a Variant for a ByRef parameter of a scalar type that travels by
	 * value: the element still takes the converted value when the call ends.
	 */
	element(
		p: ParamSymbol,
		arg: BoundArgument,
		backs: JsId[],
	): { value: JsExpr; temp: JsId; conversion: Conversion } | null {
		const e = arg.expression;
		if (p.type.kind !== 'scalar' || arg.passing !== 'ref' || e?.kind !== 'CallOrIndex') return null;
		const inv = this.L.ctx.bound.invocation(e);
		if (inv?.kind !== 'dynamic' || inv.whole) return null;
		if (this.L.ctx.bound.binding(e.target)?.kind === 'dynamic') return null;
		const { values, named } = this.late(e.args);
		const base = this.L.held.base(
			this.L.value(e.target),
			e.args.map((a) => a.value),
		);
		const names = named ? [named] : [];
		const read = this.L.settle(rtCall('idxTo', base, values, lit(p.type.vt), ...names));
		const back = this.L.ctx.declare(this.L.ctx.temp('ref'));
		backs.push(back);
		const from: Lowered = {
			expr: back,
			repr: { kind: 'value', vt: 12 },
			type: this.L.typeOf(e),
		};
		const to = this.L.ctx.program.sigs.repr(p);
		return {
			value: assign(back, read),
			temp: back,
			conversion: {
				ask: (x) => this.L.scalar({ ...from, expr: rtCall('valOf', x) }).expr,
				take: (x) => this.L.coerce.toRepr({ ...from, expr: x }, to),
				asks: true,
				fails: true,
			},
		};
	}

	/**
	 * A reference whose static type does not say that it holds what `p` takes: an element read from
	 * a Variant, an Object given for a class (error 13 for another one). A copy is converted, and
	 * where a debug build passes a reference and the ordinary one a value, so is that value.
	 */
	checkedRef(p: ParamSymbol, e: Expression, backs: JsId[]): Conversion {
		const { program } = this.L.ctx;
		const repr = program.sigs.repr(p);
		if (repr.kind === 'array' || repr.vt === 12 || repr.vt === 8192) return SAME;
		const from = this.L.typeOf(e);
		const name = this.L.checkedClass(p.type, from);
		if (from.kind !== 'variant' && name === null) return SAME;
		const checked = lit(program.analysis.checkedParams.has(p));
		const arg = (ref: JsExpr): JsExpr =>
			this.L.settle(rtCall('refArg', ref, lit(repr.vt), lit(name ?? undefined), checked));
		if (from.kind !== 'variant') return { take: arg, checks: true, fails: true };
		const back = this.L.ctx.declare(this.L.ctx.temp('ref'));
		backs.push(back);
		const kept = (ref: JsExpr): JsExpr => assign(back, arg(ref));
		if (p.type.kind === 'object') return { take: kept, checks: true, fails: true };
		return { ask: kept, take: (x) => x, asks: true, fails: true };
	}

	/**
	 * A `Ref` to what `e` names: a variable or parameter, an array element, a UDT field. Anything
	 * else is passed as a temporary (VBA passes a copy of an expression).
	 */
	reference(
		e: Expression,
		objects = holdsObjects(this.L.typeOf(e)),
		/** For a parameter that is a Variant: an element of an array in one locks it. */
		locks = false,
	): JsExpr {
		const names = this.L.exprs.names;
		if (e.kind === 'Name' || e.kind === 'MemberAccess') {
			const b = this.L.ctx.bound.binding(e);
			const isNew = (b?.kind === 'variable' || b?.kind === 'implicit') && b.symbol.isNew;
			const place = b ? names.place(b) : null;
			// An `As New` variable gets its object when it is read, or before if that can wait.
			if (place && isNew) return names.autoNewRef(place, b.symbol);
			if (place) return place.ref();
			if (b?.kind === 'dynamic' && b.fallback && e.kind === 'Name')
				return this.L.settle(names.dynamicRef(b));
			if (b?.kind === 'udtField' && e.kind === 'MemberAccess') {
				const record = prop(names.object(e), 'v');
				if (!this.L.ctx.lifetime) return rtCall('fieldRef', record, lit(b.field.name));
				this.L.ctx.pins++;
				return rtCall('pinF', record, lit(b.field.name));
			}
		}
		if (e.kind === 'CallOrIndex') {
			const inv = this.L.ctx.bound.invocation(e);
			if (inv?.kind === 'dynamic' && inv.whole) return this.reference(e.target, objects);
			if (inv?.kind === 'index') {
				// The callee borrows the element: its array is locked for the call (`HeldLowerer.called`).
				this.L.ctx.pins++;
				this.L.ctx.elements++;
				const arr = this.L.calls.arrayOf(e.target);
				// An element of an `As New` array gets its object before it is referenced.
				const create = this.L.calls.newElement(e.target, this.L.typeOf(e));
				const given = e.args.map((a) => a.value);
				if (!create && e.target.kind !== 'Name' && objectLast(this.L, given))
					return evaluatedFirst(this.L, this.indices(e.args), (at) => rtCall('pinE', arr, at));
				return create
					? rtCall('pinN', arr, this.indices(e.args), create)
					: rtCall('pinE', arr, this.indices(e.args));
			}
			// `v(i)` on a Variant: its element when it holds an array (decided at run time).
			if (inv?.kind === 'dynamic' && this.L.ctx.bound.binding(e.target)?.kind !== 'dynamic') {
				const { values, named } = this.late(e.args);
				const names = named ? [named] : [];
				if (this.baseLast(e.target, e.args)) {
					this.L.ctx.pins++;
					this.L.ctx.elements++;
					const fn = locks ? 'idxHold' : 'idxRef';
					return evaluatedFirst(this.L, values, (t) =>
						this.L.settle(rtCall(fn, this.L.value(e.target), t)),
					);
				}
				const base = this.L.held.base(
					this.L.value(e.target),
					e.args.map((a) => a.value),
				);
				// Its array is locked as above.
				this.L.ctx.pins++;
				this.L.ctx.elements++;
				return this.L.settle(rtCall(locks ? 'idxHold' : 'idxRef', base, values, ...names));
			}
		}
		return this.temporary(e, objects);
	}

	/**
	 * An expression passed ByRef: a temporary cell (it copies arrays and UDTs itself). When objects
	 * are counted and the parameter can hold one, the called procedure counts what it holds.
	 */
	private temporary(e: Expression, objects: boolean): JsExpr {
		return this.cell(this.L.value(e), objects);
	}

	/** A cell for a value given to a ByRef parameter. */
	cell(value: JsExpr, objects: boolean): JsExpr {
		return rtCall(this.L.ctx.program.lifetimes && objects ? 'tmpO' : 'tmp', value);
	}

	/** What reads the Variant again that holds the array `e` is an element of, or null. */
	private holder(e: Expression): JsExpr {
		if (e.kind !== 'CallOrIndex' || !this.inVariant(e) || !isPlain(this.L.ctx.bound, e.target))
			return lit(null);
		return arrow([], this.L.value(e.target));
	}

	/** Whether the variable an index is applied to is read only after the index has run. */
	baseLast(target: Expression, args: readonly Argument[]): boolean {
		const { bound } = this.L.ctx;
		return (
			isPlain(bound, target) &&
			!args.some((a) => a.name) &&
			objectLast(
				this.L,
				args.map((a) => a.value),
			)
		);
	}

	/** An element of an array in a Variant: `v(0)`, where v is a variable. */
	inVariant(e: Expression): boolean {
		return (
			e.kind === 'CallOrIndex' &&
			this.L.ctx.bound.invocation(e)?.kind === 'dynamic' &&
			!this.L.ctx.module.basic &&
			this.isReference(e)
		);
	}

	/** True for an expression `reference` can point at: a variable, or an element or field of one. */
	isReference(e: Expression): boolean {
		const { bound } = this.L.ctx;
		if (e.kind === 'Name' || e.kind === 'MemberAccess') {
			const b = bound.binding(e);
			if (!b) return false;
			if (b.kind === 'udtField')
				return e.kind === 'MemberAccess' && (!e.object || this.isReference(e.object));
			return b.kind === 'dynamic' ? !!b.fallback : this.L.exprs.names.place(b) !== null;
		}
		if (e.kind !== 'CallOrIndex') return false;
		const kind = bound.invocation(e)?.kind;
		return (kind === 'index' || kind === 'dynamic') && this.isReference(e.target);
	}

	/** A dynamic member has no bound parameter list to normalize items().
	 * Empty subscripts still identify the array variable. A parenthesized
	 * expression such as (items) remains a value. */
	private lateArgument(a: Argument, refs: boolean): JsExpr {
		const e = a.value;
		if (!e) return rt('MISSING');
		if (!refs || a.byVal) return this.L.value(e);
		const target =
			e.kind === 'CallOrIndex' && !e.args.length && this.L.typeOf(e.target).kind === 'array'
				? e.target
				: e;
		if (!this.isReference(target)) return this.L.held.made(e, this.L.value(e));
		const ref = this.passed(target);
		if (!a.name) return ref;
		const named = rtCall('namedRef', ref);
		return this.L.ctx.program.analysis.lazyWaits ? this.L.settle(named) : named;
	}

	/** The implementation may name its parameters differently. Through the interface,
	 * evaluate arguments in declaration order and dispatch them positionally. */
	forInterface(proc: BoundProcedure, args: readonly Argument[]): JsExpr | undefined {
		const slots: Argument[] = [];
		for (const arg of args) {
			const name = arg.name?.name.toLowerCase();
			const i = name ? proc.params.findIndex((p) => p.name.toLowerCase() === name) : slots.length;
			if (i < 0 || slots[i]) return;
			slots[i] = arg;
		}
		const items = Array.from(slots, (a) => (a ? this.lateArgument(a, true) : rt('MISSING')));
		return array(
			this.L.held.list(
				Array.from(slots, (a) => a?.value),
				items,
			),
		);
	}

	/** Array indices as a JS array of raw Longs. */
	indices(args: readonly Argument[]): JsExpr {
		const list = args.map((a) => a.value);
		if (this.evaluatedFirst(list)) {
			const values = this.L.held.list(
				list,
				list.map((e) => this.L.value(e as Expression)),
			);
			return this.L.settle(rtCall('ixs', array(values)));
		}
		return array(list.map((e) => this.index(e)));
	}

	/**
	 * All indexes are evaluated before the first is converted: that shows only when an earlier one
	 * may fail to convert, or have a default member to read, and a later one may fail or run code.
	 */
	private evaluatedFirst(list: readonly (Expression | null)[]): boolean {
		const { bound } = this.L.ctx;
		let last = list.length - 1;
		while (last > 0 && isInert(bound, list[last] as Expression)) last--;
		if (list.some((e) => !e)) return false;
		return list.slice(0, Math.max(0, last)).some((e) => {
			const type = this.L.typeOf(e as Expression);
			return !(type.kind === 'scalar' && [2, 3, 17].includes(type.vt));
		});
	}

	index(e: Expression | null): JsExpr {
		if (!e) return rtCall('raise', lit(9));
		const l = this.L.scalar(this.L.expr(e));
		if (l.repr.kind === 'raw' && (l.repr.vt === 2 || l.repr.vt === 3)) return l.expr;
		if (l.repr.kind === 'raw' && l.repr.vt === 5) return rtCall('ixD', l.expr);
		return rtCall('ix', this.L.coerce.toValue(l));
	}

	/** Library arguments padded to the entry's parameters (`undefined` when omitted). */
	library(
		site: CallSite,
		through = false,
		locks: readonly number[] = [],
		kind?: ListKind,
	): JsExpr[] {
		const sources = site.params.map((a) => a?.expression);
		return this.L.order.list(
			sources.map((e, i) => {
				if (e && locks.includes(i) && this.inVariant(e)) {
					const later = sources.slice(i + 1);
					if (callsCode(this.L.ctx.bound, later))
						return {
							source: e,
							reads: 'now',
							lower: () => rtCall('rd', this.reference(e, undefined, true)),
						};
				}
				return { source: e, reads: 'late', lower: () => (e ? this.L.value(e) : lit(undefined)) };
			}),
			(s, items) => (through ? this.L.held.through(s, items) : this.L.held.list(s, items)),
			kind,
		);
	}

	/** The same for a function with a ParamArray after `fixed` parameters: its items as one list. */
	libraryRest(site: CallSite, fixed: number, through = false): JsExpr[] {
		const params = site.params.slice(0, fixed).map((a) => a?.expression);
		const held = this.L.order.list(
			[
				...params.map((e) => ({
					source: e,
					reads: 'late' as const,
					lower: () => (e ? this.L.value(e) : lit(undefined)),
				})),
				...site.rest.map((e) => ({
					source: e,
					reads: 'place' as const,
					lower: () => this.L.restValue(e),
				})),
			],
			(s, items) => (through ? this.L.held.through(s, items) : this.L.held.list(s, items)),
		);
		return [...held.slice(0, params.length), array(held.slice(params.length))];
	}

	/**
	 * Late-bound arguments: positional arguments and a map for named ones.
	 * With `refs`, variables travel as references (a member call: a compiled class's ByRef
	 * parameter then writes back; host objects receive the values). `stored` is the value a store
	 * evaluates after them.
	 */
	late(
		args: readonly Argument[],
		refs = false,
		stored: Expression | null = null,
		/** Elements stay what they were when `stored` clears their array (`$.stand`). */
		keeps = false,
	): LateArguments {
		const positional = args.filter((a) => !a.name);
		const named = args.filter((a) => a.name);
		// Variables travel as references, so a compiled class's ByRef parameter writes back.
		const all = this.L.held.list(
			[...positional, ...named].map((a) => a.value),
			[...positional, ...named].map((a) => {
				const given = this.lateArgument(a, refs);
				return keeps && a.value && refersToElement(given)
					? rtCall('keptEl', given, this.holder(a.value))
					: given;
			}),
			stored,
		);
		const values = array(all.slice(0, positional.length));
		if (named.length === 0) return { values, named: null };
		const map = rtCall(
			'named',
			array(named.map((a) => lit(a.name?.name ?? ''))),
			array(all.slice(positional.length)),
		);
		return { values, named: map };
	}
}
