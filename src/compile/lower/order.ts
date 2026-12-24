// Evaluates calls before the code around them: those Office runs ahead of a statement, and those of
// a list before the variables they may change (`src/order`). Each goes to a temporary, which the
// expression lowerer then finds in place of the call.
import type { Argument, Expression, Statement } from 'vba-interpreter/lang';
import { waiting, type ListKind, type Reads } from '../../order/deferred';
import { aheadOf, aheadOfCall, aheadOfStore } from '../../order/ahead';
import { assign, exprStmt, rtCall, seq } from '../ir/build';
import type { JsExpr, JsStmt } from '../ir/nodes';
import type { Lowering } from './lowering';
import type { Lowered } from './repr';

type Operand = Expression | null | undefined;

/** One item of a list: what it is lowered from, when it is read, and how. */
export interface ListItem {
	readonly source: Operand;
	readonly reads: Reads;
	readonly lower: () => JsExpr;
}

export class OrderLowerer {
	/** The calls already evaluated, with what holds their results. */
	private readonly done = new Map<Expression, Lowered>();

	constructor(private readonly L: Lowering) {}

	/** What holds the result of `e`, when it has run already. */
	result(e: Expression): Lowered | undefined {
		return this.done.size === 0 ? undefined : this.done.get(e);
	}

	/** Lowers `work` with `calls` evaluated by `before`, in order, in front of it. */
	after<T>(calls: readonly Expression[], work: () => T): { before: JsExpr[]; result: T } {
		const waiting = calls.filter((call) => !this.done.has(call));
		const before = waiting.map((call) => {
			const value = this.L.expr(call);
			const { ctx } = this.L;
			const t = ctx.declare(ctx.temp('ahead'));
			this.done.set(call, { ...value, expr: t });
			const held = ctx.lifetime && value.repr.kind === 'value' && this.L.held.holds(call);
			if (held) ctx.pins++;
			return assign(t, held ? rtCall('hw', value.expr) : value.expr);
		});
		const result = work();
		for (const call of waiting) this.done.delete(call);
		return { before, result };
	}

	/** An expression evaluated on its own (a condition, a bound) as `work` lowers it. */
	alone(e: Expression, work: () => JsExpr): JsExpr {
		if (this.L.ctx.module.basic) return work();
		const { before, result } = this.after(
			aheadOf(this.L.ctx.bound, e, (x) => this.isVariable(x)),
			work,
		);
		return before.length > 0 ? seq(...before, result) : result;
	}

	store(target: Expression, value: Expression, work: () => JsStmt[]): JsStmt[] {
		if (this.L.ctx.module.basic) return work();
		return this.statement(
			aheadOfStore(this.L.ctx.bound, target, value, (x) => this.isVariable(x)),
			work,
		);
	}

	called(
		s: Statement,
		callee: Expression,
		args: readonly Argument[],
		work: () => JsStmt[],
	): JsStmt[] {
		if (this.L.ctx.module.basic) return work();
		return this.statement(
			aheadOfCall(this.L.ctx.bound, s, callee, args, (x) => this.isVariable(x)),
			work,
		);
	}

	private statement(calls: readonly Expression[], work: () => JsStmt[]): JsStmt[] {
		const { before, result } = this.after(calls, work);
		return [...before.map(exprStmt), ...result];
	}

	private isVariable(e: Expression): boolean {
		return this.L.calls.args.isReference(e);
	}

	/**
	 * A list of arguments as `wrap` holds them, its calls evaluated in front of the first item where
	 * an earlier one waits for them.
	 */
	list(
		items: readonly ListItem[],
		wrap: (sources: readonly Operand[], values: readonly JsExpr[]) => JsExpr[],
		kind: ListKind = 'argument',
	): JsExpr[] {
		const { ctx } = this.L;
		const plan = ctx.module.basic ? null : waiting(ctx.bound, items, kind);
		if (!plan)
			return wrap(
				items.map((x) => x.source),
				items.map((x) => x.lower()),
			);
		const first: { source: Operand; value: JsExpr; at: number }[] = [];
		const last: typeof first = [];
		items.forEach(({ source, lower }, at) => {
			const waits = plan[at];
			if (waits === 'run') first.push({ source, value: lower(), at });
			else if (waits === 'wait') last.push({ source, value: lower(), at });
			else {
				const { before, result } = this.after(waits as readonly Expression[], lower);
				for (const value of before) first.push({ source: null, value, at: -1 });
				last.push({ source, value: result, at });
			}
		});
		const all = [...first, ...last];
		const held = wrap(
			all.map((x) => x.source),
			all.map((x) => x.value),
		);
		const out: JsExpr[] = [];
		const early = first.map(({ at }, i) => {
			const value = held[i] as JsExpr;
			if (at < 0) return value;
			const t = ctx.declare(ctx.temp('arg'));
			out[at] = t;
			return assign(t, value);
		});
		last.forEach(({ at }, i) => (out[at] = held[first.length + i] as JsExpr));
		out[0] = seq(...early, out[0] as JsExpr);
		return out;
	}
}
