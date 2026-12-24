// The arguments of a compiled procedure in its native convention. VBA evaluates all of them before
// it converts any to its parameter's type, then converts them from left to right: in
// `T "x", F()`, F runs before "x" fails. JavaScript's own order does the same when no conversion
// before the last evaluation can be told from one after it, which is the usual case and costs
// nothing. Otherwise the arguments go through temporaries, evaluated in front of the first one.
//
// In a procedure that counts objects, an argument is held while a later one runs code, and what is
// given to a call that reads a default member until the procedure has its parameters.
import type { Expression } from 'vba-interpreter/lang';
import { isVariant } from 'vba-interpreter/semantic';
import type {
	BoundArgument,
	BoundProcedure,
	CallSite,
	ParamSymbol,
	VariableSymbol,
} from 'vba-interpreter/semantic';
import { forEachChild } from 'vba-interpreter/lang';
import { array, assign, lit, method, rtCall, seq } from '../../ir/build';
import type { JsExpr, JsId } from '../../ir/nodes';
import { holdsObjects } from '../analysis';
import { refersToElement } from '../held';
import type { Lowering } from '../lowering';
import type { Lowered } from '../repr';
import { FOLLOWS, waiting, type Waits } from '../../../order/deferred';
import { isConstant, isInert } from '../../../order/runs-code';
import type { ArgumentLowerer } from './args';
import { conversionTo, SAME, type Conversion } from './conversion';

/** One argument: how it is evaluated, then what makes of it what the parameter takes. */
interface Item {
	readonly source: Expression | null;
	readonly value: JsExpr;
	readonly conversion: Conversion;
	/** It holds nothing whatever its source: a scalar, a reference. */
	readonly plain: boolean;
	/** An element of a ParamArray. */
	readonly rest?: boolean;
	/** The temporary `value` already assigns, if any. */
	readonly temp?: JsId;
	/** Read when the call takes it, as the reference it is declared to be would be. */
	readonly late?: boolean;
	/** Evaluated before the arguments. */
	readonly done?: boolean;
	/** The calls in it, which run where it stands though it is read after all calls of the list. */
	readonly before?: readonly JsExpr[];
}

export interface NativeArguments {
	readonly args: JsExpr[];
	/** A conversion can run code: the object the procedure is called on is held as well. */
	readonly drops: boolean;
}

/** The value a Property Let or Set is given, evaluated before the arguments. */
export interface GivenValue {
	readonly source: Expression | null;
	readonly value: JsExpr;
	readonly conversion: Conversion;
}

const OMITTED: Item = { source: null, value: lit(undefined), conversion: SAME, plain: true };

export class NativeArgumentLowerer {
	constructor(
		private readonly L: Lowering,
		private readonly args: ArgumentLowerer,
	) {}

	/**
	 * The arguments of `proc` (without the receiver). `backs` gets the temporaries of those that may
	 * be variables of another type than their parameter: the call gives them back (`$.back`).
	 */
	lower(
		proc: BoundProcedure,
		site: CallSite,
		backs: JsId[],
		given: GivenValue | null = null,
	): NativeArguments {
		const items: Item[] = [];
		const params = given ? proc.params.slice(0, -1) : proc.params;
		const plan = this.L.ctx.module.basic
			? null
			: waiting(this.L.ctx.bound, [
					...site.params.map((a) => ({
						source: a?.expression,
						reads: a?.passing === 'ref' ? ('place' as const) : ('late' as const),
					})),
					...site.rest.map((source) => ({ source, reads: 'now' as const })),
					...(given || proc.params.at(-1)?.paramArray ? [FOLLOWS] : []),
				]);
		let rest = -1;
		params.forEach((p, i) => {
			if (!p.paramArray) {
				const arg = site.params[i] ?? null;
				const e = arg?.expression;
				if (!e) return void items.push(OMITTED);
				const waits = plan?.[i];
				const { before, result } = this.L.order.after(typeof waits === 'object' ? waits : [], () =>
					this.item(p, arg, e, site, i, backs),
				);
				items.push(before.length > 0 ? { ...result, before } : result);
				return;
			}
			rest = items.length;
			const { items: values } = this.args.rest(site, backs);
			values.forEach((value, n) => {
				const plain = site.restPassing?.[n] === 'ref';
				items.push({ source: site.rest[n] ?? null, value, conversion: SAME, plain, rest: true });
			});
		});
		if (given) items.push({ ...given, plain: false, done: true });
		const drops = items.some((x) => x.conversion.asks);
		const out = this.inOrder(proc, items, drops, plan);
		if (rest >= 0) out.splice(rest, 0, rtCall('pArr', array(out.splice(rest, site.rest.length))));
		return { args: out, drops };
	}

	private item(
		p: ParamSymbol,
		arg: BoundArgument,
		e: Expression,
		site: CallSite,
		index: number,
		backs: JsId[],
	): Item {
		const { sigs } = this.L.ctx.program;
		const plain = arg.passing === 'ref' || !holdsObjects(p.type);
		if (sigs.byRef(p)) {
			const objects = holdsObjects(p.type);
			if (arg.passing === 'ref') {
				const variant = isVariant(p.type) && !this.L.ctx.module.basic;
				const ref = this.args.passed(e, objects, variant && this.args.inVariant(e));
				// A variable declared as a class lends what it holds, and takes it back.
				const lends = variant && this.args.lends(e);
				const back = lends ? this.L.ctx.declare(this.L.ctx.temp('ref')) : null;
				if (back) backs.push(back);
				const value = back ? assign(back, rtCall('lent', ref)) : ref;
				return { source: e, value, conversion: this.args.checkedRef(p, e, backs), plain };
			}
			const cur = this.L.exprs.operators.currency(e, p.type);
			if (cur) return { source: e, value: rtCall('tmp', cur.expr), conversion: SAME, plain };
			const read = this.L.expr(e);
			const from = objects ? { ...read, expr: this.made(p, e, read.expr) } : read;
			const to = conversionTo(this.L, p, from, e);
			const cell = (x: JsExpr): JsExpr =>
				this.args.cell(
					this.L.coerce.toValue({ expr: to.take(x), repr: sigs.repr(p), type: p.type }),
					objects,
				);
			return { source: e, value: from.expr, conversion: { ...to, take: cell }, plain };
		}
		const element = this.args.element(p, arg, backs);
		if (element) return { source: e, ...element, plain };
		const later = [...site.params.slice(index + 1).map((a) => a?.expression), ...site.rest];
		if (arg.passing === 'ref' && this.changes(e, later)) return this.late(p, e, plain);
		const cur = this.L.exprs.operators.currency(e, p.type);
		if (cur && p.type.kind === 'scalar' && p.type.name === 'Currency')
			return { source: e, value: cur.expr, conversion: SAME, plain };
		const read = this.L.expr(e);
		const makes = isVariant(p.type) && arg.passing !== 'ref' && !this.args.isReference(e);
		const from = makes ? { ...read, expr: this.L.held.made(e, read.expr) } : read;
		return { source: e, value: from.expr, conversion: conversionTo(this.L, p, from, e), plain };
	}

	/**
	 * An object made for a ByRef parameter is the parameter's alone: the statement holds only one
	 * that is converted to the class the parameter is declared as.
	 */
	private made(p: ParamSymbol, e: Expression, value: JsExpr): JsExpr {
		const { ctx, order, held } = this.L;
		if (!ctx.lifetime || ctx.module.basic) return value;
		const from = this.L.typeOf(e);
		const converts =
			p.type.kind === 'object' &&
			p.type.className !== null &&
			(from.kind === 'variant' || (from.kind === 'object' && from.className === null));
		const ahead = order.result(e) !== undefined;
		if (ahead === converts || !held.holds(e)) return value;
		ctx.pins++;
		return rtCall(converts ? 'hw' : 'uh', value);
	}

	/** A variable a later argument may change before a ByRef parameter that travels by value has it. */
	private late(p: ParamSymbol, e: Expression, plain: boolean): Item {
		const from = this.L.expr(e);
		const ref = this.args.reference(e);
		const read: Lowered = { ...from, expr: ref, repr: { kind: 'value', vt: 12 } };
		const to = conversionTo(this.L, p, read, e);
		const conversion = { ...to, fails: true, take: (x: JsExpr) => to.take(method(x, 'get')) };
		if (!to.ask) return { source: e, value: ref, conversion, plain, late: true };
		const { ask } = to;
		return {
			source: e,
			value: ref,
			conversion: { ...to, ask: (x: JsExpr) => ask(method(x, 'get')) },
			plain,
			late: true,
		};
	}

	/** Whether evaluating one of `later` can change the variable `e` names. */
	private changes(e: Expression, later: readonly (Expression | null | undefined)[]): boolean {
		const { held, ctx } = this.L;
		if (!later.some((x) => held.runs(x))) return false;
		const b = e.kind === 'Name' ? ctx.bound.binding(e) : undefined;
		const own =
			(b?.kind === 'variable' && b.symbol.scope === 'local') ||
			(b?.kind === 'param' && !ctx.program.sigs.byRef(b.symbol));
		if (!own) return true;
		return later.some((x) => x != null && mentions(this.L, x, b.symbol as VariableSymbol));
	}

	/** Whether the variable `x` reads has another value once `later` was evaluated. */
	private changed(x: Item, later: readonly Item[]): boolean {
		return (
			x.source?.kind === 'Name' &&
			x.late !== true &&
			this.changes(
				x.source,
				later.map((y) => y.source),
			)
		);
	}

	/** The items as arguments whose evaluations all come before their conversions. */
	private inOrder(
		proc: BoundProcedure,
		items: readonly Item[],
		drops: boolean,
		plan: Waits | null,
	): JsExpr[] {
		const { L } = this;
		const { bound, lifetime } = L.ctx;
		const last = plan ? items.length - 1 : this.lastEvaluated(items);
		const values = L.held.unlocked(
			items.map((x) => x.source),
			items.map((x) => x.value),
		);
		let held = 0;
		const runsAfter = (i: number): boolean =>
			items.some((x, j) => (j > i && L.held.runs(x.source)) || (j >= i && x.conversion.asks));
		const hold = (x: Item, i: number, value: JsExpr): JsExpr => {
			if (!lifetime || !x.source || L.typeOf(x.source).kind === 'scalar') return value;
			if (x.plain && !x.conversion.asks) return value;
			if (!runsAfter(i)) return value;
			held++;
			return x.rest ? rtCall('hv', value, lit(true)) : rtCall('hv', value);
		};
		const element = items.findIndex((x) => refersToElement(x.value));
		const first: JsExpr[] = [];
		const ready: JsExpr[] = [];
		const evaluate = (x: Item, i: number): JsExpr => {
			const value = hold(x, i, values[i] as JsExpr);
			if (
				i > last ||
				value.k === 'lit' ||
				(value.k === 'id' && !this.changed(x, items.slice(i + 1))) ||
				(x.source && isConstant(bound, x.source))
			)
				return value;
			if (x.temp) {
				first.push(value);
				return x.temp;
			}
			const t = L.ctx.declare(L.ctx.temp('arg'));
			first.push(assign(t, value));
			return t;
		};
		// The calls of the list first, then what waits for them.
		const waits = (i: number): boolean => (plan?.[i] ?? 'run') !== 'run';
		items.forEach((x, i) => {
			if (x.before) first.push(...x.before);
			if (!waits(i)) ready[i] = evaluate(x, i);
		});
		items.forEach((x, i) => {
			if (waits(i)) ready[i] = evaluate(x, i);
		});
		const asked = this.askedFirst(items, ready, first);
		const out = items.map((x, i): JsExpr => {
			const { ask, take } = x.conversion;
			if (!ask || asked) return take(ready[i] as JsExpr);
			const answer = ask(ready[i] as JsExpr);
			const free = element >= 0 && element < i && L.ctx.statement !== null;
			return take(free ? L.held.withoutLocks(answer, true) : answer);
		});
		const end = out.length - 1;
		if (held > 0) {
			L.ctx.pins++;
			const handed = drops && L.ctx.program.analysis.asked.has(proc);
			out[end] = rtCall(handed ? 'ho' : 'hr', out[end] as JsExpr, lit(held));
		}
		if (first.length > 0) out[0] = seq(...first, out[0] as JsExpr);
		return out;
	}

	/**
	 * The last argument whose evaluation has to come before an earlier one's conversion, or -1:
	 * one that can fail or run code after a conversion that can, or that code may change.
	 */
	private lastEvaluated(items: readonly Item[]): number {
		const { bound } = this.L.ctx;
		const matters = (from: Item, to: Item): boolean => {
			const e = to.source;
			if (!e) return false;
			// It only has to be held before a default member is read.
			if (to.done) return this.L.ctx.lifetime && from.conversion.asks === true;
			if (from.conversion.asks && !isConstant(bound, e)) return true;
			if (from.conversion.fails && !isInert(bound, e)) return true;
			return (from.conversion.copies || from.late === true) && this.L.held.runs(e);
		};
		for (let j = items.length - 1; j > 0; j--)
			if (items.slice(0, j).some((x) => matters(x, items[j] as Item))) return j;
		return this.checkedBeforeAsked(items) ? items.length - 1 : -1;
	}

	/** An object is checked before a later argument's default member would be read. */
	private checkedBeforeAsked(items: readonly Item[]): boolean {
		const check = items.findIndex((x) => x.conversion.checks);
		return check >= 0 && items.some((x, i) => i > check && x.conversion.asks);
	}

	/** Reads the default members in front of the object checks, which come after all of them. */
	private askedFirst(items: readonly Item[], ready: JsExpr[], first: JsExpr[]): boolean {
		if (!this.checkedBeforeAsked(items)) return false;
		items.forEach((x, i) => {
			if (!x.conversion.ask) return;
			const t = this.L.ctx.declare(this.L.ctx.temp('arg'));
			first.push(assign(t, x.conversion.ask(ready[i] as JsExpr)));
			ready[i] = t;
		});
		return true;
	}
}

/** Whether `e` names the variable or parameter `symbol`. */
function mentions(L: Lowering, e: Expression, symbol: VariableSymbol): boolean {
	const b = e.kind === 'Name' ? L.ctx.bound.binding(e) : undefined;
	if ((b?.kind === 'variable' || b?.kind === 'param') && b.symbol === (symbol as unknown))
		return true;
	let found = false;
	forEachChild(e, (child) => {
		found ||= mentions(L, child as Expression, symbol);
	});
	return found;
}
