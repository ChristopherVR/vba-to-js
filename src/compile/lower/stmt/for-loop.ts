// For ... Next ([MS-VBAL] 5.4.2.3). A loop whose counter, end and step are raw numbers is a
// JavaScript loop with the runtime's overflow check on the step; any other goes through the runtime's
// comparison and addition. Office converts the start, end and step of a typed counter to its type,
// one after the other, and those of a Variant to the widest type of the three.
import type { Expression, ForStatement } from 'vba-interpreter/lang';
import { isVariant, VARIANT } from 'vba-interpreter/semantic';
import { assign, bin, cond, exprStmt, ifStmt, lit, not, rtCall } from '../../ir/build';
import type { JsExpr, JsId, JsStmt } from '../../ir/nodes';
import { LowerError } from '../errors';
import { RefPlace, type Place } from '../places';
import { boundaryReprOf, type Lowered } from '../repr';
import { isInert } from '../../../order/runs-code';
import { callsOut, endHeader, type StatementScope } from './context';

const CHECK: Readonly<Record<number, string>> = { 2: 'ckInt', 3: 'ckLng' };

/** The whole numbers a counter of each type holds. */
const LIMITS: Readonly<Record<number, number>> = { 2: 0x7fff, 3: 0x7fffffff };

/** A constant bound as a counter of type `vt` takes it: rounded to even; null when it cannot. */
function constantFor(vt: number, value: number): number | null {
	if (vt === 5) return value;
	const limit = LIMITS[vt];
	if (limit === undefined)
		return Number.isInteger(value) && value >= 0 && value < 256 ? value : null;
	const down = Math.floor(value);
	const even = down % 2 === 0 ? down : down + 1;
	const whole = value - down === 0.5 ? even : Math.round(value);
	return whole > limit || whole < -limit - 1 ? null : whole;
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
		// Plain Basic compares and adds the bounds as they are.
		const basic = this.L.ctx.module.basic;
		if (isVariant(place.type) || basic) this.variantFor(s, place, pre, pins);
		else this.typedFor(s, place, pre, pins);
	}

	/** A counter of a declared type, held as a number or as the runtime's value of that type. */
	private typedFor(s: ForStatement, counter: Place, pre: readonly JsStmt[], pins: number): void {
		const { ctx } = this.L;
		const { repr, type } = counter;
		const raw = repr.kind === 'raw';
		const vt = repr.kind === 'array' ? 12 : repr.vt;
		const convert = (e: Expression): JsExpr =>
			this.L.order.alone(e, () => this.L.coerce.toRepr(this.L.scalar(this.L.expr(e)), repr));
		const constant = (e: Expression | null): number | null => {
			const value = e && this.literalNumber(e);
			return value === null ? null : constantFor(vt, value);
		};
		const held = (value: number): JsExpr =>
			raw ? lit(value) : rtCall('letAs', lit(vt), rtCall('vInt', lit(value)));
		const slot = (name: string, e: Expression | null, stores: JsStmt[]): JsId => {
			const to = ctx.declare(ctx.temp(name));
			const value = constant(e);
			const known = e ? value : 1;
			const stored = known !== null && (raw || !e) ? held(known) : convert(e as Expression);
			stores.push(exprStmt(assign(to, stored)));
			return to;
		};

		// Start, end and step: each is evaluated and converted before the next one is evaluated.
		const start = convert(s.start);
		const bounds: JsStmt[] = [];
		// A step that fails leaves the end of the last run too.
		const waits = ctx.flat && s.step !== null && constant(s.step) === null;
		const last = slot(waits ? 'bound' : 'end', s.end, bounds);
		const end = waits ? ctx.declare(ctx.temp('end')) : last;
		const fixed = s.step === null ? 1 : raw ? constant(s.step) : null;
		// Only an Integer or a Long has its step of 1 in the code, where a jump into the loop finds it.
		const coded = !ctx.flat || (s.step === null && CHECK[vt] !== undefined);
		const step = fixed !== null && coded ? null : slot('step', s.step, bounds);
		if (waits) bounds.push(exprStmt(assign(end, last)));
		const inert =
			start.k === 'lit' ||
			// A start that does not convert leaves the bounds of the last run, so they wait for it.
			(!ctx.flat &&
				constant(s.end) !== null &&
				(s.step === null || constant(s.step) !== null) &&
				isInert(ctx.bound, s.start) &&
				constantFor(vt, 1) !== null &&
				this.L.typeOf(s.start).kind === 'scalar');
		let first = start;
		let stores = [...bounds];
		if (!inert) {
			const from = ctx.declare(ctx.temp('start'));
			stores = [exprStmt(assign(from, start)), ...bounds];
			first = from;
		}
		const drops = [s.counter, s.start, s.end, s.step].some((e) => e && callsOut(this.scope, e));
		const begun = this.header(
			pins,
			[...pre, ...stores, counter.write(first)],
			// Storing a number drops nothing: only a call in the header can.
			!raw || drops,
		);

		// A header that failed or that a jump passed by leaves the bounds of the last run, first 0.
		const kept = (id: JsId): JsExpr =>
			ctx.flat ? bin('||', id, raw ? lit(0) : rtCall('vInt', lit(0))) : id;
		const by = step ? kept(step) : held(fixed ?? 1);
		if (!raw) {
			const value = (): JsExpr => this.L.coerce.toValue({ expr: counter.read(), repr, type });
			this.loop(s, begun, rtCall('forCont', value(), kept(end), by), () => {
				const sum = rtCall('add', value(), by, lit(true));
				return [
					counter.write(
						this.L.coerce.toRepr({ expr: sum, repr: { kind: 'value', vt: 12 }, type }, repr),
					),
				];
			});
			return;
		}
		const c = counter.read();
		const up = bin('<=', c, kept(end));
		const down = bin('>=', c, kept(end));
		const test = step ? cond(bin('>=', by, lit(0)), up, down) : (fixed ?? 1) >= 0 ? up : down;
		const next = bin('+', c, by);
		const check = CHECK[vt];
		this.loop(s, begun, test, () => [counter.write(check ? rtCall(check, next) : next)]);
	}

	/**
	 * A Variant counter: the bounds are evaluated, and converted to one type. In a procedure with
	 * jumps a header that fails leaves the bounds of the last run, and none make error 92 of Next.
	 */
	private variantFor(s: ForStatement, counter: Place, pre: readonly JsStmt[], pins: number): void {
		const { ctx } = this.L;
		const { basic } = ctx.module;
		const temp = (name: string): JsId => ctx.declare(ctx.temp(name));
		const [end, step, from, to, by] = [
			temp('end'),
			temp('step'),
			temp('start'),
			temp('bound'),
			temp('by'),
		];
		const held = (expr: JsExpr): Lowered => ({
			expr,
			repr: { kind: 'value', vt: 12 },
			type: VARIANT,
		});
		const store = (id: JsId, value: JsExpr): JsStmt => exprStmt(assign(id, value));
		const value = (e: Expression): JsExpr =>
			this.L.order.alone(e, () => this.L.coerce.toValue(this.L.expr(e)));
		const simple = (e: Expression): JsExpr => this.L.order.alone(e, () => this.L.simpleValue(e));
		// An object given for the start is read after the other bounds.
		const kind = this.L.typeOf(s.start).kind;
		const late = kind === 'object' || kind === 'variant';
		const bounds: JsStmt[] = [
			store(from, late ? value(s.start) : simple(s.start)),
			store(to, simple(s.end)),
			store(by, s.step ? simple(s.step) : lit(null)),
			...(late ? [store(from, this.L.scalar(held(from)).expr)] : []),
		];
		const write = (v: JsExpr): JsStmt => counter.write(this.L.coerce.toRepr(held(v), counter.repr));
		const vt = basic ? null : temp('type');
		const code = vt
			? [
					...bounds,
					store(vt, rtCall('forType', from, to, by)),
					...pre,
					write(rtCall('forAs', vt, from)),
					store(to, rtCall('forAs', vt, to)),
					store(step, rtCall('forAs', vt, bin('||', by, rtCall('vInt', lit(1))))),
					store(end, to),
				]
			: [
					...bounds,
					store(step, by),
					store(step, rtCall('forStep', bin('||', by, rtCall('vInt', lit(1))))),
					store(end, to),
					...pre,
					write(from),
				];
		const begun = this.header(pins, code);
		const read = (): JsExpr =>
			this.L.coerce.toValue({ expr: counter.read(), repr: counter.repr, type: counter.type });
		const strict = !isVariant(counter.type);
		const test = rtCall('forCont', read(), end, step, ...(basic ? [lit(true)] : []));
		const missing = ifStmt(bin('===', end, lit(undefined)), [exprStmt(rtCall('raise', lit(92)))]);
		this.loop(s, begun, test, () => {
			// The body may have set the counter to an object, whose default member may answer later.
			const counted = { expr: counter.read(), repr: counter.repr, type: counter.type };
			const sum = rtCall('add', this.L.coerce.toValue(this.L.scalar(counted)), step, lit(strict));
			return [...(ctx.flat ? [missing] : []), write(sum)];
		});
	}

	/**
	 * The header. In a procedure with jumps it may fail under Resume Next, and the body is entered
	 * whatever the bounds are. Gives the flag that says it did not fail.
	 */
	private header(pins: number, code: readonly JsStmt[], drops = true): JsId | null {
		const { ctx } = this.L;
		const begun = ctx.flat ? ctx.declare(ctx.temp('begun')) : null;
		const mark = (on: boolean): JsStmt[] => (begun ? [exprStmt(assign(begun, lit(on)))] : []);
		this.scope.sink.code([
			...mark(false),
			...code,
			...mark(true),
			...endHeader(this.scope, pins, drops),
		]);
		return begun;
	}

	private loop(s: ForStatement, begun: JsId | null, test: JsExpr, update: () => JsStmt[]): void {
		this.scope.sink.loop({
			kind: 'For',
			leaves: this.L.ctx.program.leaves.get(s),
			pre: () => test,
			...(begun ? { first: () => bin('||', not(begun), test) } : {}),
			body: () => this.scope.body(s.body),
			update,
		});
	}

	/** A constant (`Step -1`, `To 10`), or null for what is computed. */
	private literalNumber(e: Expression): number | null {
		if (e.kind === 'NumberLiteral') return e.value;
		if (e.kind === 'Unary' && e.operator === '-' && e.operand.kind === 'NumberLiteral') {
			return -e.operand.value;
		}
		return null;
	}
}
