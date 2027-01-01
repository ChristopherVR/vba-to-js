// Programs of several files, as people write them (__projects__/<name>): the VBA prints what the
// TypeScript prints, and nothing is refused.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { reverseModules } from './index';
import { runTypeScript, runVba } from './test-support/execute';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '__projects__');

describe('projects', () => {
	for (const name of readdirSync(DIR))
		it(`${name} prints the same`, { timeout: 60_000 }, async () => {
			const files = readdirSync(join(DIR, name), { encoding: 'utf8', recursive: true })
				.filter((fileName) => fileName.endsWith('.ts'))
				.map((fileName) => ({
					fileName,
					source: readFileSync(join(DIR, name, fileName), 'utf8'),
				}));
			const app = pathToFileURL(join(DIR, name, 'app.ts')).href;
			const { main } = (await import(app)) as { main: () => unknown };
			const printed = await runTypeScript(main);
			const { modules, diagnostics } = reverseModules(files);
			expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
			expect(printed.error).toBeNull();
			expect(printed.lines.length).toBeGreaterThan(1);
			expect(await runVba(modules, 'app.main')).toEqual(printed);
		});
});
