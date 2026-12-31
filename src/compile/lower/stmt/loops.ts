// Loops: For Each ([MS-VBAL] 5.4.2.4), Do ... Loop (5.4.2.1) and While ... Wend (5.4.2.2). For is in
// `for-loop.ts`.
import type {
	DoLoopStatement,
	ForEachStatement,
	ForStatement,
	WhileStatement,
} from 'vba-interpreter/lang';
import { isStored, walksCopy } from '../../../order/left-loops';
import { takesLent } from '../../../order/lent-element';
import { assign, bin, exprStmt, ifStmt, lit, method, not, prop, rtCall, seq } from '../../ir/build';
import type { JsExpr } from '../../ir/nodes';
import { pauseIn } from '../debug';
import { constantValue } from '../expr/literals';
import { endHeader, endTest, type StatementScope } from './context';
import { counterPlace, ForLowerer } from './for-loop';

export class LoopLowerer {
	constructor(private readonly scope: StatementScope) {}

	private get L() {
		return this.scope.L;
	}

	for(s: ForStatement): void {
		new ForLowerer(this.scope).for(s);
	}

	forEach(s: ForEachStatement): void {
		const { ctx } = this.L;
		const pins = ctx.pins;
		const { place: element, pre } = counterPlace(this.scope, s.element);
		const cursor = ctx.declare(ctx.temp('each'));
		const source = this.L.expr(s.collection);
		// A Variant takes no other value while the loop walks the array it holds.
		const varies = source.repr.kind !== 'array' && !ctx.module.basic;
		const holds = varies && isStored(ctx.bound, s.collection);
		// A value of its own, which this loop cannot replace while it is locked.
		const copies = ctx.flat && varies && walksCopy(ctx.bound, s.collection);
		const walked = source.repr.kind === 'array' ? source.expr : this.L.coerce.toValue(source);
		// What no variable holds lives until the loop starts again or the procedure ends.
		const keeps =
			ctx.lifetime &&
			!ctx.module.basic &&
			source.repr.kind !== 'array' &&
			!this.L.calls.args.isReference(s.collection);
		const kept = keeps ? ctx.declare(ctx.temp('walked')) : null;
		if (kept) ctx.holdBlock(kept, this.L.typeOf(s.collection));
		const free = copies ? rtCall('eachFree', cursor, walked) : walked;
		const holder = kept ? assign(kept, rtCall('ws', free, kept)) : free;
		const group = ctx.flat ? ctx.declare(ctx.temp('group')) : null;
		const object = element.type.kind === 'object' && !ctx.module.basic;
		const options =
			group && !ctx.module.basic
				? [lit(holds), lit(object), cursor, lit(copies)]
				: [...(holds || object ? [lit(holds)] : []), ...(object ? [lit(true)] : [])];
		const start = exprStmt(assign(cursor, rtCall('each', group ?? holder, ...options)));
		const close = method(cursor, 'close');
		// A counted loop's cursor is released with the procedure's variables instead.
		const plain = exprStmt(ctx.flat || ctx.lifetime ? bin('&&', cursor, close) : close);
		// A ByRef Variant parameter given a variable of another type.
		const lent =
			!ctx.module.basic && takesLent(ctx.bound, s)
				? [
						exprStmt(
							rtCall(
								'eachTakes',
								this.L.calls.args.reference(s.element),
								...(group ? [cursor] : []),
							),
						),
					]
				: [];
		const cleanup =
			ctx.flat || ctx.lifetime ? [plain, exprStmt(assign(cursor, lit(undefined)))] : [plain];
		if (ctx.lifetime) ctx.holdBlock(cursor, this.L.typeOf(s.collection), !kept);
		// Under On Error the cursor first holds a broken one, which a failed start leaves in place: the
		// body then runs once.
		// A cursor that a jump left keeps its array locked until the group is evaluated.
		this.scope.sink.code([
			...pre,
			...(group
				? [
						...(ctx.module.basic ? [plain] : []),
						exprStmt(assign(cursor, rtCall('eachBroken', ...(ctx.module.basic ? [] : [cursor])))),
						exprStmt(assign(group, holder)),
					]
				: []),
			...lent,
			start,
			...endHeader(this.scope, pins),
		]);
		const next = method(cursor, 'next');
		const more = ctx.isAsync ? this.L.settle(next) : rtCall('sy', next);
		const store = (): JsExpr => {
			const cur = {
				expr: prop(cursor, 'current'),
				repr: { kind: 'value', vt: 12 } as const,
				type: element.type,
			};
			const item = this.L.coerce.toRepr(cur, element.repr);
			const name = this.L.checkedClass(element.type, null);
			const stored = element.assign(name === null ? item : rtCall('setv', item, lit(name)));
			if (!ctx.flat || ctx.module.basic || element.type.kind !== 'object') return stored;
			// An element it refuses can leave the variable Nothing.
			const nothing = this.L.coerce.toRepr(constantValue('NOTHING'), element.repr);
			const bad = rtCall('eachBad', cur.expr, ...(name === null ? [] : [lit(name)]));
			return seq(bin('&&', bad, element.assign(nothing)), stored);
		};
		// A loop that comes to its end leaves its variable Empty or Nothing; Exit For does not. One that
		// did not start empties a Variant only, and not when an unallocated array is why.
		const stays = prop(cursor, element.type.kind === 'variant' ? 'keeps' : 'broken');
		const none = constantValue(element.type.kind === 'variant' ? 'E' : 'NOTHING');
		const cleared = (): JsExpr =>
			seq(
				bin('||', stays, element.assign(this.L.coerce.toRepr(none, element.repr))),
				...(ctx.flat ? [bin('&&', prop(cursor, 'broken'), rtCall('eachFails', cursor))] : []),
				lit(false),
			);
		const going = (): JsExpr => (ctx.module.basic ? more : bin('||', more, cleared()));
		// Moving on and storing the element are one step: a Resume after a store that failed goes on
		// with the next element.
		const step = (): JsExpr => {
			const stored = seq(bin('||', prop(cursor, 'broken'), store()), lit(true));
			return bin('&&', bin('&&', cursor, going()), stored);
		};
		this.scope.sink.loop({
			kind: 'For',
			leaves: this.L.ctx.program.leaves.get(s),
			pre: () => (ctx.flat ? step() : going()),
			body: () => {
				this.scope.sink.code([
					...(ctx.flat ? [] : [exprStmt(store())]),
					// What the element replaced goes before the body runs.
					...(ctx.lifetime ? endHeader(this.scope, ctx.pins) : []),
				]);
				this.scope.body(s.body);
			},
			// A jump into the body found no cursor.
			...(ctx.flat && !ctx.module.basic
				? { again: [ifStmt(not(cursor), [exprStmt(rtCall('raise', lit(92)))])] }
				: {}),
			cleanup,
			...(ctx.lifetime ? { unprotected: true } : {}),
		});
	}

	doLoop(s: DoLoopStatement): void {
		const c = s.condition;
		const test = (): JsExpr => {
			if (!c) return pauseIn(this.L.ctx, s, lit(true));
			const test = endTest(this.scope, [c.expression], () =>
				c.position === 'pre' ? this.L.condition(c.expression) : this.L.truth(c.expression),
			);
			const t = pauseIn(this.L.ctx, c, test);
			return c.mode === 'While' ? t : not(t);
		};
		this.scope.sink.loop({
			kind: 'Do',
			leaves: this.L.ctx.program.leaves.get(s),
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
			leaves: this.L.ctx.program.leaves.get(s),
			pre: () => {
				const test = endTest(this.scope, [s.condition], () => this.L.condition(s.condition));
				return pauseIn(this.L.ctx, s, test);
			},
			body: () => this.scope.body(s.body),
		});
	}
}
