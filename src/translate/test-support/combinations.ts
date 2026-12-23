// The programs of `__parity__` with the options that change how code is written or run, together:
// exact numbers in synchronous and asynchronous translations, and a debug build that steps through
// every statement. None of them changes what a program prints.
import { describe, expect, it } from 'vitest';
import type { VbaModuleInput } from '../../front/project';
import { runVba } from '../../compile/test-support/run-vba';
import { reverseModules } from '../../reverse/index';
import { filesFor, outcome, PROGRAMS } from './programs';
import { translateAndRun } from './run';

interface Tested {
	readonly name?: string;
	readonly modules: readonly VbaModuleInput[];
}

/** Runs `modules` with exact numbers, and the VBA they translate back to. */
export async function exact({ name = '', modules }: Tested, async: boolean) {
	const options = { async, exactNumbers: async ? ('string' as const) : ('bigint' as const) };
	const run = await translateAndRun(modules, 'M', 'Main', {}, filesFor({ name }), options);
	const back = reverseModules(
		run.result.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
	);
	const again = await runVba(
		back.modules.map((m) => ({ name: m.name, kind: m.kind, source: m.code })),
		'Main',
		{ session: filesFor({ name }) },
	);
	return [run, again] as const;
}

export const stepping = { breakOnEntry: true, onPause: () => Promise.resolve('stepInto' as const) };

/** How many test files share the programs, so that they run on as many workers. */
const PARTS = 4;

/** The tests of every fourth program, starting at `part` (0 to 3): one test file for each part. */
export function describeCombinations(part: number): void {
	const programs = PROGRAMS.filter((_, i) => i % PARTS === part);
	describe('options together', () => {
		it.each(programs.map((p) => [p.name, p] as const))('%s', async (_name, p) => {
			const stepped = await runVba(p.modules, 'Main', {
				debugger: stepping,
				session: filesFor(p),
			});
			expect(outcome(stepped.output, stepped.result.error)).toBe(p.prints);
			for (const async of [false, true]) {
				const [run, again] = await exact(p, async);
				expect(outcome(run.printed, run.error)).toBe(p.prints);
				expect(outcome(again.output, again.result.error)).toBe(p.prints);
			}
		});
	});
}
