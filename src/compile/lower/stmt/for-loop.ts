// For ... Next ([MS-VBAL] 5.4.2.3). A loop whose counter, end and step are raw numbers is a
// JavaScript loop with the runtime's overflow check on the step; any other goes through the runtime's
// comparison and addition, as the end and step keep their own types.
import type { Expression, ForStatement } from 'vba-interpreter/lang';
import { isVariant } from 'vba-interpreter/semantic';
import { assign, bin, cond, exprStmt, ifStmt, lit, not, rtCall } from '../../ir/build';
import type { JsExpr, JsId, JsStmt } from '../../ir/nodes';
import { LowerError } from '../errors';
import { RefPlace, type Place } from '../places';
import { boundaryReprOf, isNumRaw, type Lowered } from '../repr';
import { callsOut, endHeader, type StatementScope } from './context';

const CHECK: Readonly<Record<number, string>> = { 2: 'ckInt', 3: 'ckLng' };

/** A number held raw, which compares and adds as itself. */
const isExact = (l: Lowered): boolean => isNumRaw(l.repr);
const isDouble = (l: Lowered): boolean => l.repr.kind === 'raw' && l.repr.vt === 5;

/** What a For header evaluates besides its start, and the borrows lowered before it. */
interface Header {
	readonly pre: readonly JsStmt[];
	readonly end: Lowered;
	readonly step: Lowered | null;
	readonly pins: number;
}

/** A loop's variable, and what makes a reference to it first when it is a record's field. */
export function counterPlace(
	{ L }: StatementScope,
	e: Expression,
): { readonly place: Place; readonly pre: JsStmt[] } {
	const { ctx } = L;
	const b = ctx.bound.binding(e);
	const place = b ? L.exprs.names.place(b) : null;
	if (place) return { place, pre: [] };
	if (b?.kind !== 'udtField') throw new LowerError('A For counter must be a variable', e.span);
	const ref = ctx.declare(ctx.temp('field'));
	return {
		place: new RefPlace(ref, boundaryReprOf(b.field.type), b.field.type),
		pre: [exprStmt(assign(ref, L.calls.args.reference(e)))],
	};
}

export class ForLowerer {
	constructor(private readonly scope: StatementScope) {}

	private get L() {
		return this.scope.L;
	}

	for(s: ForStatement): void {
		const { pins } = this.L.ctx;
		const { place, pre } = counterPlace(this.scope, s.counter);
		const vt = place.repr.kind === 'raw' ? place.repr.vt : 0;
		const end = this.L.scalar(this.L.expr(s.end));
		const step = s.step === null ? null : this.L.scalar(this.L.expr(s.step));
		const raw = (vt === 2 || vt === 3 || vt === 5) && isExact(end);
		if (raw && (!step || (isExact(step) && (vt === 5 || !isDouble(step)))))
			this.rawFor(s, place, vt, { pre, end, step, pins });
		else this.valueFor(s, place, { pre, end, step, pins });
	}

	/**
	 * A numeric counter whose end and step are numbers too: compared and added as they are. The
	 * bounds are all evaluated before the counter changes.
	 */
	private rawFor(
		s: ForStatement,
		counter: Place,
		vt: number,
		{ pre, end: limit, step: by, pins }: Header,
	): void {
		const { ctx } = this.L;
		const start = this.L.raw(s.start, vt);
		const end = ctx.declare(ctx.temp('end'));
		const literal = s.step === null ? 1 : this.literalNumber(s.step);
		const bounds: [JsId, JsExpr][] = [[end, this.L.coerce.toRaw(limit, 5)]];
		let step: JsExpr;
		if (literal !== null || !by) step = lit(literal ?? 1);
		else {
			const computed = ctx.declare(ctx.temp('step'));
			step = computed;
			bounds.push([computed, this.L.coerce.toRaw(by, 5)]);
		}
		// Storing a number drops nothing: only a call in the header can.
		const drops = [s.counter, s.start, s.end, s.step].some((e) => e && callsOut(this.scope, e));
		const begun = this.header(
			pre,
			pins,
			(stores) => this.startLast(s, start, (v) => counter.write(v), stores(bounds)),
			drops,
		);
		const c = counter.read();
		const up = bin('<=', c, end);
		const down = bin('>=', c, end);
		const test =
			literal !== null ? (literal >= 0 ? up : down) : cond(bin('>=', step, lit(0)), up, down);
		const next = bin('+', c, step);
		const check = CHECK[vt];
		this.loop(s, begun, literal !== null ? end : step, test, () => [
			counter.write(check ? rtCall(check, next) : next),
		]);
	}

	/**
	 * The header. In a procedure with jumps it may fail under Resume Next and run again: a loop that
	 * ran before keeps the bounds it had, so they are stored together, and the body is entered
	 * whatever they are. Gives the flag that says it did not fail.
	 */
	private header(
		pre: readonly JsStmt[],
		pins: number,
		code: (stores: (bounds: readonly [JsId, JsExpr][]) => JsStmt[]) => JsStmt[],
		drops = true,
	): JsId | null {
		const { ctx } = this.L;
		const begun = ctx.flat ? ctx.declare(ctx.temp('begun')) : null;
		const store = ([to, value]: [JsId, JsExpr]): JsStmt => exprStmt(assign(to, value));
		const together = (bounds: readonly [JsId, JsExpr][]): JsStmt[] => {
			if (!begun || bounds.length < 2) return bounds.map(store);
			const read = bounds
				.slice(0, -1)
				.map(([, value]): [JsId, JsExpr] => [ctx.declare(ctx.temp('bound')), value]);
			return [
				...read.map(store),
				store(bounds.at(-1) as [JsId, JsExpr]),
				...read.map(([from], i) => store([(bounds[i] as [JsId, JsExpr])[0], from])),
			];
		};
		this.scope.sink.code([
			...(begun ? [store([begun, lit(false)])] : []),
			...pre,
			...code(together),
			...(begun ? [store([begun, lit(true)])] : []),
			...endHeader(this.scope, pins, drops),
		]);
		return begun;
	}

	/**
	 * The header's code: the start value first, stored once the bounds are known (at once when
	 * they are constants, which cannot tell).
	 */
	private startLast(
		s: ForStatement,
		start: JsExpr,
		write: (v: JsExpr) => JsStmt,
		bounds: readonly JsStmt[],
	): JsStmt[] {
		const constant = (e: Expression | null) => e === null || this.literalNumber(e) !== null;
		if (start.k === 'lit' || (constant(s.end) && constant(s.step)))
			return start.k === 'lit' ? [...bounds, write(start)] : [write(start), ...bounds];
		const from = this.L.ctx.declare(this.L.ctx.temp('start'));
		return [exprStmt(assign(from, start)), ...bounds, write(from)];
	}

	/** `begun`: the header did not fail; `last` is what it stores last, undefined before it ran. */
	private loop(
		s: ForStatement,
		begun: JsId | null,
		last: JsExpr,
		test: JsExpr,
		update: () => JsStmt[],
	): void {
		// In a procedure with jumps the header may not have run, or have failed under Resume Next:
		// the body runs then, and its Next raises error 92.
		const { flat } = this.L.ctx;
		const missing = bin('===', last, lit(undefined));
		this.scope.sink.loop({
			kind: 'For',
			pre: () => test,
			...(begun ? { first: () => bin('||', not(begun), test) } : {}),
			body: () => this.scope.body(s.body),
			update: () => [
				...(flat ? [ifStmt(missing, [exprStmt(rtCall('raise', lit(92)))])] : []),
				...update(),
			],
		});
	}

	/** A constant step (`Step -1`, `Step 2`), or null when it is computed. */
	private literalNumber(e: Expression): number | null {
		if (e.kind === 'NumberLiteral') return e.value;
		if (e.kind === 'Unary' && e.operator === '-' && e.operand.kind === 'NumberLiteral') {
			return -e.operand.value;
		}
		return null;
	}

	private valueFor(
		s: ForStatement,
		counter: Place,
		{ pre, end: limit, step: by, pins }: Header,
	): void {
		const { ctx } = this.L;
		const end = ctx.declare(ctx.temp('end'));
		const step = ctx.declare(ctx.temp('step'));
		const { toValue, toRepr } = {
			toValue: (l: Lowered) => this.L.coerce.toValue(l),
			toRepr: (l: Lowered) => this.L.coerce.toRepr(l, counter.repr),
		};
		const asValue = (): JsExpr =>
			toValue({ expr: counter.read(), repr: counter.repr, type: counter.type });
		const start = this.L.scalar(this.L.expr(s.start));
		// The start is converted to the counter's type when it is stored, after the bounds.
		const store = (v: JsExpr) =>
			counter.write(toRepr(v === start.expr ? start : { ...start, expr: v }));
		const begun = this.header(pre, pins, (stores) =>
			this.startLast(
				s,
				start.expr,
				store,
				stores([
					[end, toValue(limit)],
					[step, by ? rtCall('forStep', toValue(by)) : rtCall('vInt', lit(1))],
				]),
			),
		);
		const strict = !isVariant(counter.type);
		const basic = ctx.module.basic ? [lit(true)] : [];
		this.loop(s, begun, step, rtCall('forCont', asValue(), end, step, ...basic), () => {
			// The body may have set the counter to an object, whose default member may answer later.
			const counted = { expr: counter.read(), repr: counter.repr, type: counter.type };
			const sum = rtCall('add', toValue(this.L.scalar(counted)), step, lit(strict));
			return [
				counter.write(toRepr({ expr: sum, repr: { kind: 'value', vt: 12 }, type: counter.type })),
			];
		});
	}
}
