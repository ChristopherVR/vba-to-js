// The shared conformance corpus (cases captured from real Excel) through `compileProgram`. The
// corpus and its runner ship in vba-interpreter's source tree, not its package, so this suite runs
// only while vba-interpreter is linked from a checkout. `conformance-known.json` lists the cases
// that still fail (each with the reason in docs/architecture.md); it may only shrink: a listed case
// that passes fails this suite until it is removed from the list.
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import known from './conformance-known.json';
import { compileProgram } from './compile';

const pkg = dirname(createRequire(import.meta.url).resolve('vba-interpreter/package.json'));
const runner = join(pkg, 'src', 'conformance', 'run.ts');
const available = existsSync(runner);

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
});
