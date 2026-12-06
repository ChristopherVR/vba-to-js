import { DEFAULT_EXEC_LIMITS } from 'vba-interpreter/exec';
import { VbaAbort, VbaRuntimeError } from 'vba-interpreter/runtime';
import { describe, expect, it } from 'vitest';
import { assign, bin, exprStmt, letStmt, lit, prop, rt, rtCall } from '../../ir/build';
import type { JsExpr, JsId, JsStmt } from '../../ir/nodes';
import { runIr } from '../../test-support/run-ir';
import { ControlFlowLowerer } from './dispatch';
import { InstrBuilder } from './instructions';

const id = (name: string): JsId => ({ k: 'id', name });
const I = id('v_i');
const LOG = id('v_log');
const inc = (v: JsId, by = 1): JsStmt => exprStmt(assign(v, rtCall('ckLng', bin('+', v, lit(by)))));
const raise = (n: number): JsStmt => exprStmt(rtCall('raise', lit(n)));
/** `log = log * 10 + digit`, to record the order statements ran in. */
const mark = (digit: number): JsStmt =>
	exprStmt(assign(LOG, bin('+', bin('*', LOG, lit(10)), lit(digit))));
const errNumber: JsExpr = prop(
	rtCall('mget', rt('errObj'), lit('Number'), { k: 'array', items: [] }),
	'v',
);

function run(build: (b: InstrBuilder) => void, result: JsExpr = LOG) {
	const b = new InstrBuilder();
	build(b);
	const body = [
		letStmt(I, lit(0)),
		letStmt(LOG, lit(0)),
		...new ControlFlowLowerer(b.list).lower(result),
	];
	return runIr({ id: id('p_test'), params: [], rest: null, async: false, body });
}

describe('ControlFlowLowerer', () => {
	it('loops with GoTo and a branch', () => {
		const r = run((b) => {
			b.label('top')
				.code([inc(I)], 1)
				.branch(bin('<', I, lit(5)), 'done', 2)
				.jump('top')
				.label('done');
		}, I);
		expect(r.call()).toBe(5);
	});

	it('runs GoSub and Return, and raises 3 for Return without GoSub', () => {
		const r = run((b) => {
			b.code([mark(1)], 1)
				.push({ k: 'gosub', target: 'sub', line: 2 })
				.code([mark(3)], 3);
			b.push({ k: 'exit', value: LOG })
				.label('sub')
				.code([mark(2)], 5)
				.push({ k: 'return', line: 6 });
		});
		expect(r.call()).toBe(123);
		const bad = run((b) => {
			b.push({ k: 'return', line: 1 });
		});
		expect(() => bad.call()).toThrow(VbaRuntimeError);
	});

	it('continues after the failing statement under On Error Resume Next', () => {
		const r = run((b) => {
			b.push({ k: 'onerror', mode: 'next', line: 1 })
				.code([mark(1), raise(11), mark(9)], 2)
				.code([mark(2)], 3);
		});
		expect(r.call()).toBe(12);
	});

	it('enters the true path when a branch condition fails under Resume Next', () => {
		const r = run((b) => {
			b.push({ k: 'onerror', mode: 'next', line: 1 });
			b.branch(rtCall('raise', lit(13)), 'else', 2)
				.code([mark(1)], 3)
				.jump('end')
				.label('else')
				.code([mark(2)], 4)
				.label('end');
		});
		expect(r.call()).toBe(1);
	});

	it('jumps to a handler and resumes next, retry, or at a label', () => {
		const r = run((b) => {
			b.push({ k: 'onerror', mode: 'goto', target: 'h', line: 1 });
			b.code([mark(1), raise(5)], 2)
				.code([mark(2)], 3)
				.push({ k: 'exit', value: LOG });
			b.label('h')
				.code([mark(7)], 5)
				.push({ k: 'resume', mode: 'next', line: 6 });
		});
		expect(r.call()).toBe(172);
		const retry = run((b) => {
			b.push({ k: 'onerror', mode: 'goto', target: 'h', line: 1 });
			b.code([inc(I), { k: 'if', test: bin('<', I, lit(3)), then: [raise(5)], else: null }], 2);
			b.push({ k: 'exit', value: I }).label('h').push({ k: 'resume', mode: 'retry', line: 4 });
		}, I);
		expect(retry.call()).toBe(3);
	});

	it('sets Err in the handler and clears it on Resume', () => {
		const r = run((b) => {
			b.push({ k: 'onerror', mode: 'goto', target: 'h', line: 1 }).code([raise(11)], 2);
			b.code([exprStmt(assign(I, bin('+', bin('*', I, lit(100)), errNumber)))], 3).push({
				k: 'exit',
				value: I,
			});
			b.label('h')
				.code([exprStmt(assign(I, errNumber))], 5)
				.push({ k: 'resume', mode: 'next', line: 6 });
		}, I);
		expect(r.call()).toBe(1100);
	});

	it('propagates an error raised inside the handler and raises 20 for Resume outside one', () => {
		const r = run((b) => {
			b.push({ k: 'onerror', mode: 'goto', target: 'h', line: 1 })
				.code([raise(5)], 2)
				.push({ k: 'exit', value: null });
			b.label('h').code([raise(6)], 4);
		});
		expect(() => r.call()).toThrow(/Overflow/);
		const outside = run((b) => {
			b.push({ k: 'resume', mode: 'next', line: 1 });
		});
		expect(() => outside.call()).toThrow(/Resume without error/);
	});

	it('records line numbers for Erl and dispatches On n GoTo', () => {
		const r = run((b) => {
			b.label('10', 10).push({
				k: 'ongoto',
				selector: lit(2),
				targets: ['a', 'b'],
				gosub: false,
				line: 1,
			});
			b.label('a')
				.code([mark(1)], 2)
				.label('b')
				.code([mark(2)], 3);
		});
		expect(r.call()).toBe(2);
	});

	it('stops a runaway jump loop at the step limit, untrappably', () => {
		const b = new InstrBuilder().push({ k: 'onerror', mode: 'next', line: 1 }).label('t').jump('t');
		const body = new ControlFlowLowerer(b.list).lower(null);
		const r = runIr(
			{ id: id('p_x'), params: [], rest: null, async: false, body },
			{ limits: { ...DEFAULT_EXEC_LIMITS, maxSteps: 1000 } },
		);
		expect(() => r.call()).toThrow(VbaAbort);
		expect(r.services.guard.g.executed).toBeGreaterThan(1000);
	});

	it('reports Erl as the last line number passed', () => {
		const ERL_READ = { k: 'id', name: '$erl' } as const;
		const r = run((b) => {
			b.label('10', 10)
				.code([mark(1)], 1)
				.label('20', 20)
				.code([mark(2)], 2);
		}, ERL_READ);
		expect(r.call()).toBe(20);
	});
});
