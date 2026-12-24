// The order of evaluation, checked on generated expressions: a few hundred that mix reads with
// effects (`i++`, assignments, `pop`, calls that change what others read), always the same ones. Each
// prints its value and what is left of the variables, as TypeScript and as the VBA written for it.
import { stripTypeScriptTypes } from 'node:module';
import { describe, expect, it } from 'vitest';
import { reverseModules } from '../index';
import { runTypeScript, runVba } from '../test-support/execute';
import { generatedProgram } from '../test-support/order-programs';

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];
const PER_PROGRAM = 45;

/** The `main` of a program given as text. */
function entry(source: string): () => unknown {
	const code = stripTypeScriptTypes(source).replace('export function main', 'function main');
	return new Function(`${code}\nreturn main;`)() as () => unknown;
}

describe('the order of evaluation', () => {
	for (const seed of SEEDS)
		it(`is TypeScript's in generated expressions (${seed})`, { timeout: 30_000 }, async () => {
			const source = generatedProgram(seed, PER_PROGRAM);
			const { modules, diagnostics } = reverseModules([{ fileName: 'Order.ts', source }]);
			expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
			const expected = await runTypeScript(entry(source));
			expect(expected.error).toBeNull();
			expect(await runVba(modules, 'Order.main')).toEqual(expected);
		});
});
