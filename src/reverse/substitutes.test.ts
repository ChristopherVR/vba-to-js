// The reverse translator's substitutes, one TypeScript program per family in __substitutes__:
// - golden: the VBA written for it, with the diagnostics (`__substitutes__/<name>.vba.txt`);
// - behaviour: the VBA, run in vba-interpreter, prints what the TypeScript printed.
// Each program exports `main`, which prints with console.log.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { reverseModules, type ReverseResult } from './index';
import { runTypeScript, runVba } from './test-support/execute';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '__substitutes__');
const PROGRAMS = readdirSync(DIR).filter((f) => f.endsWith('.ts'));

const lf = (s: string): string => s.replace(/\r\n/g, '\n');

/** The modules and diagnostics as one text: each module after a header comment. */
function written(result: ReverseResult): string {
	const out: string[] = [];
	for (const d of result.diagnostics)
		out.push(`' ${d.severity} ${d.code} ${d.span.start.line}:${d.span.start.column} ${d.message}`);
	for (const m of result.modules) out.push(`' ==== ${m.fileName}`, lf(m.code).trimEnd());
	return `${out.join('\n')}\n`;
}

describe('substitutes', () => {
	for (const file of PROGRAMS) {
		const name = file.replace(/\.ts$/, '');
		const source = readFileSync(join(DIR, file), 'utf8');
		const result = reverseModules([{ fileName: file, source }]);

		it(`${name}: writes the expected VBA`, () => {
			const path = join(DIR, `${name}.vba.txt`);
			const text = written(result);
			if (process.env.UPDATE_GOLDEN || !existsSync(path)) writeFileSync(path, text);
			expect(text).toBe(lf(readFileSync(path, 'utf8')));
			expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
		});

		it(`${name}: prints what the TypeScript prints`, { timeout: 60_000 }, async () => {
			const program = (await import(pathToFileURL(join(DIR, file)).href)) as {
				main: () => unknown;
			};
			const ts = await runTypeScript(program.main);
			const vba = await runVba(result.modules, `${name}.main`);
			expect(vba).toEqual(ts);
		});
	}
});
