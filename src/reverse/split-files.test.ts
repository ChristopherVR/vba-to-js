// The programs of __substitutes__ again, each divided over two files: what a file imports is written
// like what it declares itself, and prints the same.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { reverseModules } from './index';
import { runTypeScript, runVba } from './test-support/execute';
import { splitProgram } from './test-support/split-program';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '__substitutes__');

const PROGRAMS = readdirSync(DIR)
	.filter((f) => f.endsWith('.ts'))
	.flatMap((file) => {
		const files = splitProgram(readFileSync(join(DIR, file), 'utf8'));
		return files ? [{ file, files }] : [];
	});

describe('programs of two files', () => {
	it('are most of the programs', () => expect(PROGRAMS.length).toBeGreaterThan(60));

	for (const { file, files } of PROGRAMS)
		it(`${file} prints the same`, { timeout: 60_000 }, async () => {
			const { modules, diagnostics } = reverseModules(files);
			expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
			const { main } = (await import(pathToFileURL(join(DIR, file)).href)) as {
				main: () => unknown;
			};
			expect(await runVba(modules, 'app.main')).toEqual(await runTypeScript(main));
		});
});
