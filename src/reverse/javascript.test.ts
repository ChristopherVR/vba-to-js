// Plain JavaScript as people wrote it, in CommonJS modules and without a type anywhere
// (__javascript__/<name>): the VBA prints what the JavaScript prints, and nothing is refused.
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { reverseModules, type TsModuleInput } from './index';
import { runTypeScript, runVba } from './test-support/execute';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '__javascript__');

/** Loads `app.js` of the files as Node does: each file is a function of `require` and `module`. */
function load(files: readonly TsModuleInput[]): { main: () => unknown } {
	const loaded = new Map<string, { exports: unknown }>();
	const node = createRequire(import.meta.url);
	// The VBA runs on Windows: a program sees that here too, unless it opens files of this machine.
	const isLocal = files.some(({ source }) => /require\('(?:node:)?fs/.test(source));
	const ofNode = (path: string): unknown => {
		const module = node(path) as Record<string, unknown>;
		if (/^(?:node:)?os$/.test(path)) return { ...module, EOL: '\r\n', platform: () => 'win32' };
		return /^(?:node:)?path$/.test(path) && !isLocal ? module.win32 : module;
	};
	const open = (path: string): unknown => {
		const file = files.find(({ fileName: f }) => f === path || f === `${path}.js`);
		if (!file) return ofNode(path);
		const known = loaded.get(file.fileName);
		if (known) return known.exports;
		const module = { exports: {} };
		loaded.set(file.fileName, module);
		const need = (to: string): unknown =>
			open(to.startsWith('.') ? posix.join(posix.dirname(file.fileName), to) : to);
		// oxlint-disable-next-line no-new-func -- the samples next to this test
		new Function('require', 'module', 'exports', file.source)(need, module, module.exports);
		return module.exports;
	};
	return open('app.js') as { main: () => unknown };
}

describe('plain JavaScript', () => {
	for (const name of readdirSync(DIR))
		it(`${name} prints the same`, { timeout: 60_000 }, async () => {
			const files = readdirSync(join(DIR, name), { encoding: 'utf8', recursive: true })
				.filter((fileName) => fileName.endsWith('.js'))
				.map((fileName) => ({
					fileName: fileName.replaceAll('\\', '/'),
					source: readFileSync(join(DIR, name, fileName), 'utf8'),
				}));
			const printed = await runTypeScript(load(files).main);
			const { modules, diagnostics } = reverseModules(files);
			expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
			expect(printed.error).toBeNull();
			expect(printed.lines.length).toBeGreaterThan(0);
			expect(await runVba(modules, 'app.main')).toEqual(printed);
		});
});
