// Injects the execution bounds into lowered procedures: on entry the call depth is raised and
// checked and a step is counted; every loop body (each back-edge, including the dispatch loop's
// jumps) counts a step; every exit restores the depth. The checks themselves live in the
// runtime's `ExecGuard`; the hot path here is an increment and a compare.
import { assign, bin, exprStmt, ifStmt, method, prop, unary } from '../ir/build';
import type { JsExpr, JsFunction, JsStmt } from '../ir/nodes';
import { DEPTH, GUARD, RESULT } from './internal';

/** `if (++$c.n >= $c.lim) $c.check();` */
export function tickStmt(): JsStmt {
	return ifStmt(bin('>=', unary('++', prop(GUARD, 'n')), prop(GUARD, 'lim')), [
		exprStmt(method(GUARD, 'check')),
	]);
}

const restoreDepth = (): JsStmt =>
	exprStmt(assign(prop(GUARD, 'd'), bin('-', DEPTH, { k: 'lit', value: 1 })));

export class LimitInstrumenter {
	/** Returns `fn` with depth and step checks added. */
	instrument(fn: JsFunction): JsFunction {
		const prologue: JsStmt[] = [
			{ k: 'let', kind: 'const', id: DEPTH, init: unary('++', prop(GUARD, 'd')) },
			ifStmt(bin('>', DEPTH, prop(GUARD, 'dmax')), [exprStmt(method(GUARD, 'deep'))]),
			tickStmt(),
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
				return { ...s, body: [tickStmt(), ...this.block(s.body)] };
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
