// What a statement has already evaluated while it evaluates the rest (the compiled form of
// vba-interpreter's `compile/held.ts`). An operand is no variable, so nothing counts it: while a
// later argument, or the value a store evaluates last, can run code of the program or of a host, the
// objects, arrays and records before it are held (`rt/pins.ts`). An argument list lets go once it
// is evaluated, the object of a call once it returns or, for a store, at the end of the statement. Nothing is emitted in a procedure
// that counts no objects, or when nothing later can run code.
import type { Expression } from 'vba-interpreter/lang';
import { lit, rtCall } from '../ir/build';
import type { JsExpr } from '../ir/nodes';
import { PIN_MARK } from './internal';
import type { Lowering } from './lowering';
import type { Lowered } from './repr';
import { CODE, DEFAULT, runsMore, runsOf, type Runs } from '../../order/runs-code';

type Operand = Expression | null | undefined;

const RECEIVER = 'hc';

const ELEMENTS = new Set(['pinE', 'pinN', 'idxRef', 'idxHold']);

/** Whether an argument is a reference to an element, as `ArgumentLowerer.reference` makes one. */
export function refersToElement(x: JsExpr): boolean {
	if (x.k === 'await') return refersToElement(x.operand);
	if (x.k === 'assign') return refersToElement(x.value);
	if (x.k === 'seq') return x.items.some(refersToElement);
	if (x.k !== 'call' || x.callee.k !== 'rt') return false;
	if (ELEMENTS.has(x.callee.member)) return true;
	return x.args.some(refersToElement);
}

export class HeldLowerer {
	constructor(private readonly L: Lowering) {}

	runs(e: Operand, least: Runs = DEFAULT): boolean {
		return e != null && runsOf(this.L.ctx.bound, e) >= least;
	}

	/** Whether evaluating one of `later` can drop what was evaluated before it. */
	mayDrop(later: readonly Operand[]): boolean {
		return this.L.ctx.lifetime && later.some((e) => this.runs(e));
	}

	/** The place of the last argument that may run code, or 0 when none before it needs holding. */
	private until(sources: readonly Operand[]): number {
		let last = sources.length - 1;
		while (last > 0 && !this.runs(sources[last])) last--;
		return last > 0 && sources.slice(0, last).some((e) => this.holds(e)) ? last : 0;
	}

	/**
	 * The arguments `items`, evaluated from `sources`, those before a call held until the list is
	 * done, or all until the statement ends when the value `stored` with them runs code.
	 */
	list(sources: readonly Operand[], items: readonly JsExpr[], stored: Operand = null): JsExpr[] {
		const out = this.unlocked(sources, items);
		if (this.mayDrop([stored])) {
			if (sources.some((e) => this.holds(e))) this.L.ctx.pins++;
			return out.map((x, i) => (this.holds(sources[i]) ? rtCall('hw', x) : x));
		}
		const last = this.L.ctx.lifetime ? this.until(sources) : 0;
		let n = 0;
		for (let i = 0; i < last; i++) {
			const e = sources[i];
			if (e == null || this.L.typeOf(e).kind === 'scalar') continue;
			out[i] = rtCall('hv', out[i] as JsExpr);
			n++;
		}
		if (n === 0) return out;
		this.L.ctx.pins++;
		out[last] = rtCall('hr', out[last] as JsExpr, lit(n));
		return out;
	}

	/** The arguments of a call that reads default members itself: held until `taken` ends them. */
	through(sources: readonly Operand[], items: readonly JsExpr[]): JsExpr[] {
		return items.map((x, i) => (this.holds(sources[i]) ? rtCall('hv', x) : x));
	}

	/** `result` of a call given `through(sources)`: its arguments are let go. */
	after(sources: readonly Operand[], result: JsExpr): JsExpr {
		const n = sources.filter((e) => this.holds(e)).length;
		this.L.ctx.pins++;
		return rtCall('hr', result, lit(n));
	}

	/** Whether what `e` gives may have to be held. */
	holds(e: Operand): boolean {
		return e != null && this.L.typeOf(e).kind !== 'scalar';
	}

	/** `value` of `e`, which is no variable, for a ByVal Variant: an array made for it is held. */
	made(e: Expression, value: JsExpr): JsExpr {
		const { ctx } = this.L;
		if (!ctx.lifetime || ctx.module.basic) return value;
		const type = this.L.typeOf(e);
		if (type.kind !== 'variant' && type.kind !== 'array') return value;
		ctx.pins++;
		return rtCall('ha', value);
	}

	/**
	 * An element passed ByRef locks its array while the procedure runs (error 10 for a ReDim), not
	 * while the arguments after it are evaluated: those that run code do it with the locks off.
	 */
	unlocked(sources: readonly Operand[], items: readonly JsExpr[]): JsExpr[] {
		const out = [...items];
		const first = this.L.ctx.statement ? items.findIndex(refersToElement) : -1;
		if (first < 0) return out;
		for (let i = first + 1; i < out.length; i++) {
			if (this.runs(sources[i], this.L.ctx.program.analysis.ownDefaults ? DEFAULT : CODE))
				out[i] = this.withoutLocks(out[i] as JsExpr);
		}
		return out;
	}

	/** Evaluates `x` with the arrays of the elements passed so far free. */
	withoutLocks(x: JsExpr, all = false): JsExpr {
		return rtCall('lk', rtCall('ul', PIN_MARK, ...(all ? [lit(true)] : [])), x);
	}

	/**
	 * The result of a call that was given elements ByRef: their arrays are free again, which only
	 * matters when the statement runs something else too.
	 */
	called(result: Lowered): Lowered {
		const { statement, bound } = this.L.ctx;
		if (!statement || !runsMore(bound, statement)) return result;
		return { ...result, expr: rtCall('fr', PIN_MARK, result.expr) };
	}

	/** The object of a call, or a value stored later: held when one of `later` can drop it. */
	lend(value: JsExpr, later: readonly Operand[], drops = false): JsExpr {
		if (!(drops && this.L.ctx.lifetime) && !this.mayDrop(later)) return value;
		this.L.ctx.pins++;
		return rtCall('hw', value);
	}

	/**
	 * What a call whose result the statement goes on to use is made on: held until the call returns
	 * (`returned`) when its arguments can drop it.
	 */
	receiver(value: JsExpr, later: readonly Operand[], drops = false): JsExpr {
		const lent = this.lend(value, later, drops);
		return lent === value ? value : rtCall(RECEIVER, value);
	}

	/** `result` of a call made on `on`. */
	returned(on: JsExpr | null, result: JsExpr): JsExpr {
		const inner = on?.k === 'call' && on.callee.k === 'rt' ? on : null;
		if (!inner || inner.callee.k !== 'rt') return result;
		if (inner.callee.member === 'self') return this.returned(inner.args[0] ?? null, result);
		return inner.callee.member === RECEIVER ? rtCall('hx', result) : result;
	}

	/** What an index is applied to, held while its arguments and a value to store are evaluated. */
	base(value: JsExpr, args: readonly Operand[], stored: Operand = null): JsExpr {
		return this.lend(value, [...args, stored]);
	}
}
