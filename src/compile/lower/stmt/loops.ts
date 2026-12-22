// Loops: For ([MS-VBAL] 5.4.2.3), For Each (5.4.2.4), Do ... Loop (5.4.2.1) and While ... Wend
// (5.4.2.2). A For loop over a raw Integer, Long or Double counter is a JavaScript loop with the
// runtime's overflow check on the step; any other counter goes through the runtime's Variant
// comparison and addition.
import type {
	DoLoopStatement,
	Expression,
	ForEachStatement,
	ForStatement,
	WhileStatement,
} from 'vba-interpreter/lang';
import { isVariant } from 'vba-interpreter/semantic';
import { assign, bin, cond, exprStmt, lit, method, not, prop, rtCall } from '../../ir/build';
import type { JsExpr, JsStmt } from '../../ir/nodes';
import { pauseIn } from '../debug';
import { LowerError } from '../errors';
import type { Place } from '../places';
import { endHeader, endTest, type StatementScope } from './context';

const CHECK: Readonly<Record<number, string>> = { 2: 'ckInt', 3: 'ckLng' };

export class LoopLowerer {
	constructor(private readonly scope: StatementScope) {}

	private get L() {
		return this.scope.L;
	}

	private counterPlace(e: Expression): Place {
		const b = this.L.ctx.bound.binding(e);
		const place = b ? this.L.exprs.names.place(b) : null;
		if (!place) throw new LowerError('A For counter must be a variable', e.span);
		return place;
	}

	for(s: ForStatement): void {
		const counter = this.counterPlace(s.counter);
		const repr = counter.repr;
		if (repr.kind === 'raw' && (repr.vt === 2 || repr.vt === 3 || repr.vt === 5)) {
			this.rawFor(s, counter, repr.vt);
		} else this.valueFor(s, counter);
	}

	private rawFor(s: ForStatement, counter: Place, vt: number): void {
		const ctx = this.L.ctx;
		const pins = ctx.pins;
		const start = this.L.raw(s.start, vt);
		const end = ctx.declare(ctx.temp('end'));
		const init: JsStmt[] = [counter.write(start), exprStmt(assign(end, this.L.raw(s.end, vt)))];
		const literal = s.step === null ? 1 : this.literalNumber(s.step);
		let step: JsExpr;
		if (literal !== null) step = lit(literal);
		else {
			step = ctx.declare(ctx.temp('step'));
			init.push(exprStmt(assign(step as never, this.L.raw(s.step as Expression, vt))));
		}
		this.scope.sink.code([...init, ...endHeader(this.scope, pins)]);
		const c = counter.read();
		const up = bin('<=', c, end);
		const down = bin('>=', c, end);
		const test =
			literal !== null ? (literal >= 0 ? up : down) : cond(bin('>=', step, lit(0)), up, down);
		const next = bin('+', c, step);
		const check = CHECK[vt];
		this.scope.sink.loop({
			kind: 'For',
			pre: () => test,
			body: () => this.scope.body(s.body),
			update: () => [counter.write(check ? rtCall(check, next) : next)],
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

	private valueFor(s: ForStatement, counter: Place): void {
		const ctx = this.L.ctx;
		const pins = ctx.pins;
		const end = ctx.declare(ctx.temp('end'));
		const step = ctx.declare(ctx.temp('step'));
		const asValue = (): JsExpr =>
			this.L.coerce.toValue({ expr: counter.read(), repr: counter.repr, type: counter.type });
		this.scope.sink.code([
			counter.write(this.L.coerce.toRepr(this.L.scalar(this.L.expr(s.start)), counter.repr)),
			exprStmt(assign(end, this.L.simpleValue(s.end))),
			exprStmt(assign(step, s.step ? this.L.simpleValue(s.step) : rtCall('vInt', lit(1)))),
			...endHeader(this.scope, pins),
		]);
		const strict = !isVariant(counter.type);
		this.scope.sink.loop({
			kind: 'For',
			pre: () => rtCall('forCont', asValue(), end, step),
			body: () => this.scope.body(s.body),
			update: () => {
				const sum = rtCall('add', asValue(), step, lit(strict));
				const l = { expr: sum, repr: { kind: 'value', vt: 12 } as const, type: counter.type };
				return [counter.write(this.L.coerce.toRepr(l, counter.repr))];
			},
		});
	}

	forEach(s: ForEachStatement): void {
		const ctx = this.L.ctx;
		const element = this.counterPlace(s.element);
		const cursor = ctx.declare(ctx.temp('each'));
		const source = this.L.expr(s.collection);
		const holder = source.repr.kind === 'array' ? source.expr : this.L.coerce.toValue(source);
		const start = exprStmt(assign(cursor, rtCall('each', holder)));
		const close = method(cursor, 'close');
		const cleanup = exprStmt(ctx.flat ? bin('&&', cursor, close) : close);
		// Under On Error the cursor first holds a broken one, which a failed start leaves in place.
		// A transfer back to the header closes the previous cursor before evaluating
		// the group. Cursor.close is idempotent after normal completion or Exit For.
		this.scope.sink.code(
			ctx.flat ? [cleanup, exprStmt(assign(cursor, rtCall('eachBroken'))), start] : [start],
		);
		const next = method(cursor, 'next');
		const more = ctx.isAsync ? this.L.settle(next) : rtCall('sy', next);
		this.scope.sink.loop({
			kind: 'For',
			pre: () => (ctx.flat ? bin('&&', cursor, more) : more),
			body: () => {
				const cur = {
					expr: prop(cursor, 'current'),
					repr: { kind: 'value', vt: 12 } as const,
					type: element.type,
				};
				const item = this.L.coerce.toRepr(cur, element.repr);
				const name = this.L.checkedClass(element.type, null);
				const store = element.assign(name === null ? item : rtCall('setv', item, lit(name)));
				this.scope.sink.code([
					exprStmt(ctx.flat ? bin('||', prop(cursor, 'broken'), store) : store),
				]);
				this.scope.body(s.body);
			},
			cleanup: [cleanup],
		});
	}

	doLoop(s: DoLoopStatement): void {
		const c = s.condition;
		const test = (): JsExpr => {
			if (!c) return pauseIn(this.L.ctx, s, lit(true));
			const test = endTest(this.scope, c.expression, () => this.L.condition(c.expression));
			const t = pauseIn(this.L.ctx, c, test);
			return c.mode === 'While' ? t : not(t);
		};
		this.scope.sink.loop({
			kind: 'Do',
			...(c?.position === 'pre' ? { pre: test } : {}),
			// An empty endless loop has nothing else to pause at.
			...(c?.position === 'post' || (!c && s.body.length === 0 && this.L.ctx.program.debug)
				? { post: test }
				: {}),
			body: () => this.scope.body(s.body),
		});
	}

	while(s: WhileStatement): void {
		this.scope.sink.loop({
			kind: 'While',
			pre: () => {
				const test = endTest(this.scope, s.condition, () => this.L.condition(s.condition));
				return pauseIn(this.L.ctx, s, test);
			},
			body: () => this.scope.body(s.body),
		});
	}
}
