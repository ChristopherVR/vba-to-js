// Shared arrays, checked on generated programs that change arrays under several names: each is
// written as VBA that prints what the TypeScript does, or is refused; never as VBA that prints
// something else.
import { stripTypeScriptTypes } from 'node:module';
import { describe, expect, it } from 'vitest';
import { reverseModules } from '../index';
import { aliasProgram } from '../test-support/alias-programs';
import { runTypeScript, runVba } from '../test-support/execute';

const BATCHES = [1, 2, 3, 4];
const PER_BATCH = 25;

/** The `main` of a program given as text. */
function entry(source: string): () => unknown {
	const code = stripTypeScriptTypes(source).replace('export function main', 'function main');
	return new Function(`${code}\nreturn main;`)() as () => unknown;
}

describe('arrays under several names', () => {
	for (const batch of BATCHES)
		it(`prints what TypeScript prints, or is refused (${batch})`, { timeout: 60_000 }, async () => {
			let written = 0;
			for (let i = 0; i < PER_BATCH; i++) {
				const source = aliasProgram(batch * 1000 + i, 4);
				const { modules, diagnostics } = reverseModules([{ fileName: 'Names.ts', source }]);
				const errors = diagnostics.filter((d) => d.severity === 'error');
				expect(errors.filter((d) => !d.message.startsWith('This changes an array'))).toEqual([]);
				if (errors.length) continue;
				written++;
				const expected = await runTypeScript(entry(source));
				expect(await runVba(modules, 'Names.main'), source).toEqual(expected);
			}
			expect(written).toBeGreaterThan(PER_BATCH / 2);
		});
});
