// Injects the execution bounds into lowered procedures. On entry a procedure reads the current
// run's guard (`const $g = $c.g`), enters a call level (error 28 past maxCallDepth) and counts a
// step; every loop body (each back-edge, including the dispatch loop's jumps) counts a step; every
// exit restores the depth. In an async procedure a step that asks to yield awaits `$c.park()`.
// The checks themselves are the shared `LimitGuard`'s.
import { assign, awaitExpr, bin, call, exprStmt, ifStmt, method, prop } from '../ir/build';
import type { JsExpr, JsFunction, JsStmt } from '../ir/nodes';
import { DEPTH, GUARD, RESULT, RUN_GUARD } from './internal';

/** `$g.step();`, or in an async procedure `if ($g.step()) await $c.park();` */
export function tickStmt(async: boolean): JsStmt {
	const step = method(RUN_GUARD, 'step');
	return async ? ifStmt(step, [exprStmt(awaitExpr(call(prop(GUARD, 'park'))))]) : exprStmt(step);
}

const restoreDepth = (): JsStmt =>
	exprStmt(assign(prop(RUN_GUARD, 'depth'), bin('-', DEPTH, { k: 'lit', value: 1 })));

export class LimitInstrumenter {
	private async = false;

	/** Returns `fn` with depth and step checks added. */
	instrument(fn: JsFunction): JsFunction {
		this.async = fn.async;
		const prologue: JsStmt[] = [
			{ k: 'let', kind: 'const', id: RUN_GUARD, init: prop(GUARD, 'g') },
			exprStmt(method(RUN_GUARD, 'enter')),
			{ k: 'let', kind: 'const', id: DEPTH, init: prop(RUN_GUARD, 'depth') },
			tickStmt(fn.async),
		];
		const body = this.block(fn.body);
		const last = body[body.length - 1];
		const epilogue = last && (last.k === 'return' || last.k === 'throw') ? [] : [restoreDepth()];
		return { ...fn, body: [...prologue, ...body, ...epilogue] };
	}

	private block(body: readonly JsStmt[]): JsStmt[] {
		const out: JsStmt[] = [];
		for (const s of body) {
			if (s.k === 'return') out.push(...this.exit(s.value));
			else out.push(this.stmt(s));
		}
		return out;
	}

	/** A return that restores the depth after its value is computed (it may call deeper). */
	private exit(value: JsExpr | null): JsStmt[] {
		if (value === null || value.k === 'id' || value.k === 'lit') {
			return [restoreDepth(), { k: 'return', value }];
		}
		return [
			{
				k: 'block',
				body: [
					{ k: 'let', kind: 'const', id: RESULT, init: value },
					restoreDepth(),
					{ k: 'return', value: RESULT },
				],
			},
		];
	}

	private stmt(s: JsStmt): JsStmt {
		switch (s.k) {
			case 'if':
				return { ...s, then: this.block(s.then), else: s.else ? this.block(s.else) : null };
			case 'while':
				return { ...s, body: [tickStmt(this.async), ...this.block(s.body)] };
			case 'try':
				return {
					...s,
					block: this.block(s.block),
					handler: s.handler ? this.block(s.handler) : null,
					finalizer: s.finalizer ? this.block(s.finalizer) : null,
				};
			case 'switch':
				return { ...s, cases: s.cases.map((c) => ({ ...c, body: this.block(c.body) })) };
			case 'block':
				return { ...s, body: this.block(s.body) };
			default:
				// Nested functions are instrumented on their own; other statements have no blocks.
				return s;
		}
	}
}
