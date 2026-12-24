// Programs whose recorded output is that of Excel where the interpreter still gives another one
// (`__parity__/excel.txt`): the translated TypeScript follows Excel, plain and asynchronous.
import { describe, expect, it } from 'vitest';
import { reverseModules } from '../reverse/index';
import { EXCEL_PROGRAMS, filesFor, outcome } from './test-support/programs';
import { translateAndRun } from './test-support/run';

const lines = (text: string): string[] => text.split('\n').map((line) => line.trimEnd());

describe('programs as Excel runs them', () => {
	it.each(EXCEL_PROGRAMS.map((p) => [p.name, p] as const))('%s', async (_name, p) => {
		for (const async of [false, true]) {
			const run = await translateAndRun(p.modules, 'M', 'Main', {}, filesFor(p), { async });
			expect(run.result.diagnostics).toEqual([]);
			expect(lines(outcome(run.printed, run.error))).toEqual(lines(p.prints));
			const back = reverseModules(
				run.result.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
			);
			expect(back.diagnostics).toEqual([]);
		}
	});
});
