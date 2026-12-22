// The shared conformance corpus (cases captured from real Excel) through `compileProgram`. The
// corpus and its runner ship in vba-interpreter's source tree, not its package: the suite reads them
// from a checkout (VBA_INTERPRETER_DIR, else ../vba-to-js-deps/vba-interpreter, else a linked
// package) and is skipped when there is none. CI checks out the released tag for it. `conformance-known.json` lists the cases
// that still fail (each with the reason in docs/architecture.md); it may only shrink: a listed case
// that passes fails this suite until it is removed from the list.
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import known from './conformance-known.json';
import { compileProgram } from './compile';

const pkg = dirname(createRequire(import.meta.url).resolve('vba-interpreter/package.json'));
const root = fileURLToPath(new URL('../../../', import.meta.url));
const checkouts = [
	process.env.VBA_INTERPRETER_DIR,
	join(root, '..', 'vba-to-js-deps', 'vba-interpreter'),
	pkg,
].filter((d): d is string => typeof d === 'string' && d !== '');
const runner =
	checkouts.map((d) => join(d, 'src', 'conformance', 'run.ts')).find((f) => existsSync(f)) ?? '';
const available = runner !== '';

interface Outcome {
	readonly name: string;
	readonly pass: boolean;
	readonly expected: unknown;
	readonly actual: unknown;
}
type RunConformance = (compile: typeof compileProgram) => Promise<Outcome[]>;

describe.skipIf(!available)('conformance corpus', () => {
	it('passes every case outside the known gaps, and none of the known gaps', async () => {
		const { runConformance } = (await import(/* @vite-ignore */ runner)) as {
			runConformance: RunConformance;
		};
		const outcomes = (await runConformance(compileProgram)).filter((o) => o.expected !== undefined);
		const gaps = new Set<string>(known);
		const failing = outcomes.filter((o) => !o.pass && !gaps.has(o.name));
		const fixed = outcomes.filter((o) => o.pass && gaps.has(o.name)).map((o) => o.name);
		expect(failing.map((o) => ({ name: o.name, expected: o.expected, actual: o.actual }))).toEqual(
			[],
		);
		expect(fixed, 'remove these from conformance-known.json').toEqual([]);
		console.info(`conformance: ${outcomes.filter((o) => o.pass).length}/${outcomes.length} pass`);
	}, 600_000);

	it('gives the same results as debug builds stepping through every statement', async () => {
		const { runConformance } = (await import(/* @vite-ignore */ runner)) as {
			runConformance: RunConformance;
		};
		let pauses = 0;
		const outcomes = await runConformance((options) =>
			compileProgram({
				...options,
				debugger: {
					breakOnEntry: true,
					onPause: (_pause, inspector) => {
						inspector?.variables();
						pauses++;
						return 'stepInto';
					},
				},
			}),
		);
		const gaps = new Set<string>(known);
		const failing = outcomes.filter(
			(o) => o.expected !== undefined && !o.pass && !gaps.has(o.name),
		);
		expect(failing.map((o) => o.name)).toEqual([]);
		expect(pauses).toBeGreaterThan(100_000);
	}, 600_000);
});
