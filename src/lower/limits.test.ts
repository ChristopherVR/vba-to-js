import { DEFAULT_EXEC_LIMITS } from 'vba-interpreter/exec';
import { VbaAbort } from 'vba-interpreter/runtime';
import { describe, expect, it } from 'vitest';
import { bin, call, ifStmt, lit, returnStmt, whileStmt } from '../ir/build';
import type { JsFunction, JsId } from '../ir/nodes';
import { runIr } from '../test-support/run-ir';

const id = (name: string): JsId => ({ k: 'id', name });
const N = id('a_n');
const FN = id('p_rec');

/** `function p_rec(a_n) { if (a_n > 0) return p_rec(a_n - 1); return a_n; }` */
const recursive: JsFunction = {
	id: FN,
	params: [N],
	rest: null,
	async: false,
	body: [ifStmt(bin('>', N, lit(0)), [returnStmt(call(FN, bin('-', N, lit(1))))]), returnStmt(N)],
};

describe('LimitInstrumenter', () => {
	it('restores the call depth on every return', () => {
		const r = runIr(recursive);
		expect(r.call(50)).toBe(0);
		expect(r.services.guard.d).toBe(0);
	});

	it('stops deep recursion with error 28 (Out of stack space)', () => {
		const r = runIr(recursive, { limits: { ...DEFAULT_EXEC_LIMITS, maxCallDepth: 20 } });
		expect(r.call(10)).toBe(0);
		expect(() => r.call(100)).toThrow(expect.objectContaining({ number: 28 }));
	});

	it('counts loop iterations and stops an endless loop', () => {
		const r = runIr(
			{ id: id('p_spin'), params: [], rest: null, async: false, body: [whileStmt(lit(true), [])] },
			{ limits: { ...DEFAULT_EXEC_LIMITS, maxSteps: 5000 } },
		);
		expect(() => r.call()).toThrow(/Step limit/);
	});

	it('stops at the time limit and on cancel', () => {
		let t = 0;
		const timed = runIr(
			{ id: id('p_spin'), params: [], rest: null, async: false, body: [whileStmt(lit(true), [])] },
			{ limits: { ...DEFAULT_EXEC_LIMITS, maxMillis: 50 }, now: () => (t += 1) },
		);
		expect(() => timed.call()).toThrow(/Time limit/);
		const ac = new AbortController();
		ac.abort();
		const cancelled = runIr(
			{ id: id('p_spin'), params: [], rest: null, async: false, body: [whileStmt(lit(true), [])] },
			{ signal: ac.signal },
		);
		expect(() => cancelled.call()).toThrow(VbaAbort);
	});
});
