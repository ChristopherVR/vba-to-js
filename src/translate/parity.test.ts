// Whole programs whose output is known: the compiled program, the translated TypeScript and the VBA
// that translates back from it all print the same. Each program in `__parity__` is its modules
// (`--- Name kind`) and what `Main` prints, with `error n` last when it stops on an error.
import { describe, expect, it } from 'vitest';
import { runVba as runCompiled } from '../compile/test-support/run-vba';
import { reverseModules } from '../reverse/index';
import { filesFor, outcome, PROGRAMS, TRANSLATED } from './test-support/programs';
import { translateAndRun } from './test-support/run';

describe('compiled, translated and translated back', () => {
	it.each(PROGRAMS.map((p) => [p.name, p] as const))('%s', async (_name, p) => {
		const compiled = await runCompiled(p.modules, 'Main', { session: filesFor(p) });
		expect(outcome(compiled.output, compiled.result.error)).toBe(p.prints);
		const run = await translateAndRun(p.modules, 'M', 'Main', {}, filesFor(p));
		expect(outcome(run.printed, run.error)).toBe(p.prints);
		const back = reverseModules(
			run.result.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
		);
		const again = await runCompiled(
			back.modules.map((m) => ({ name: m.name, kind: m.kind, source: m.code })),
			'Main',
			{ session: filesFor(p) },
		);
		expect(again.diagnostics).toEqual([]);
		expect(outcome(again.output, again.result.error)).toBe(p.prints);
	});
});

describe('translated as the interpreter runs it', () => {
	it.each(TRANSLATED.map((p) => [p.name, p] as const))('%s', async (_name, p) => {
		for (const async of [false, true]) {
			const run = await translateAndRun(p.modules, 'M', 'Main', {}, {}, { async });
			expect(outcome(run.printed, run.error)).toBe(p.prints);
			const files = run.result.modules.map((m) => ({ fileName: m.fileName, source: m.code }));
			const back = reverseModules(files).modules;
			const again = await translateAndRun(
				back.map((m) => ({ name: m.name, kind: m.kind, source: m.code })),
				'M',
				'Main',
				{},
				{},
				{ async },
			);
			expect(outcome(again.printed, again.error)).toBe(p.prints);
		}
	});
});
