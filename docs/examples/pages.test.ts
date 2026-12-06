// Keeps the documentation honest:
// - pages show code only through snippet imports of tested examples (no TypeScript or VBA code
//   typed into a page, where it could silently go stale), and every import points at a file;
// - every example is shown somewhere;
// - the README's code blocks are whole examples, or part of what one prints.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const docs = fileURLToPath(new URL('..', import.meta.url));
const root = join(docs, '..');
const read = (file: string): string => readFileSync(file, 'utf8').replace(/\r\n/g, '\n');

/** Hand-written pages: everything but the generated API, build output and dependencies. */
function pages(dir = docs): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		if (statSync(path).isDirectory())
			return ['node_modules', 'api', '_generated', 'examples', 'dist', 'cache'].includes(name)
				? []
				: pages(path);
		return name.endsWith('.md') ? [path] : [];
	});
}

/** Languages a page may write inline: shell commands and plain text, never code to run. */
const INLINE_ALLOWED = new Set(['sh', 'bash', 'powershell', 'text', 'json', '']);

describe('documentation pages', () => {
	const all = pages();

	it('finds the pages', () => {
		expect(all.length).toBeGreaterThan(8);
	});

	for (const page of all) {
		const name = relative(docs, page).replace(/\\/g, '/');
		const text = read(page);

		it(`${name} writes no TypeScript or VBA inline`, () => {
			const fences = [...text.matchAll(/^```(\S*)/gm)].map((m) => m[1] ?? '');
			const opening = fences.filter((_, i) => i % 2 === 0);
			expect(opening.filter((lang) => !INLINE_ALLOWED.has(lang))).toEqual([]);
		});

		it(`${name} imports only existing snippets`, () => {
			for (const m of text.matchAll(/^<<< @\/(\S+?)(?:#\S+)?(?:\{[^}]*\})?(?:\s|$)/gm)) {
				// _generated/ is written by the docs build (scripts/docs.mjs), which fails without it.
				if (m[1]!.startsWith('_generated/')) continue;
				expect(existsSync(join(docs, m[1]!)), m[1]).toBe(true);
			}
		});
	}

	it('shows every example', () => {
		const shown = new Set(
			all.flatMap((page) => [...read(page).matchAll(/^<<< @\/(\S+?)(?:\s|$)/gm)].map((m) => m[1])),
		);
		const examples = (dir: string): string[] =>
			readdirSync(join(docs, dir)).flatMap((name) => {
				const path = `${dir}/${name}`;
				// lib/ holds the sample host borrowed from the vba-interpreter guide, shown there.
				if (statSync(join(docs, path)).isDirectory()) return name === 'lib' ? [] : examples(path);
				return /\.(ts|bas)$/.test(name) && !name.endsWith('.test.ts') ? [path] : [];
			});
		// The home page shows this module through a build-time data loader instead of a snippet.
		const theme = read(join(docs, '.vitepress/theme/hero.data.ts'));
		if (theme.includes("example('hero.bas')")) shown.add('examples/vba/hero.bas');
		const unused = examples('examples').filter((path) => !shown.has(path));
		expect(unused).toEqual([]);
	});
});

describe('README', () => {
	const readme = read(join(root, 'README.md'));

	it('shows only tested examples', () => {
		const blocks = [...readme.matchAll(/^```ts\n([\s\S]*?)^```/gm)].map((m) => m[1]!);
		expect(blocks.length).toBeGreaterThan(0);
		const files = readdirSync(join(docs, 'examples'));
		const texts = (suffix: string): string[] =>
			files.filter((f) => f.endsWith(suffix)).map((f) => read(join(docs, 'examples', f)));
		const scripts = texts('.ts');
		const outputs = texts('.output.txt');
		for (const block of blocks) {
			// A block is a whole example, or part of what one prints.
			const tested = scripts.includes(block) || outputs.some((o) => o.includes(block));
			expect(tested, `README block is not a copy of an example:\n${block}`).toBe(true);
		}
	});
});
