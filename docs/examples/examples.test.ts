// Runs every code example of the documentation site, so an API change that breaks one fails CI.
// `docs/examples/<name>.ts` is a script that imports the package by name (aliased to the source
// in vitest.config.ts) and logs its results; `<name>.output.txt` is what it must log. Pages show
// both with VitePress snippet imports (`<<< @/examples/<name>.ts`).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

const here = fileURLToPath(new URL('.', import.meta.url));
const read = (file: string): string => readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const expectedOutput = (file: string): string => read(file).replace(/\n$/, '');

/** Formats what an example logs the way the output files show it. */
function show(value: unknown): string {
	if (typeof value === 'string') return value;
	return JSON.stringify(value, (_key, v: unknown) => (typeof v === 'bigint' ? `${v}n` : v));
}

const scripts = readdirSync(here)
	.filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && !f.endsWith('.d.ts'))
	.sort();
describe('documentation examples', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('finds the examples', () => {
		expect(scripts.length).toBeGreaterThan(5);
	});

	for (const file of scripts) {
		it(`${file} logs what its output file shows`, async () => {
			const lines: string[] = [];
			vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
				lines.push(args.map(show).join(' '));
			});
			await import(pathToFileURL(join(here, file)).href);
			// VBA modules use CRLF line breaks; the output files are stored with LF.
			expect(lines.join('\n').replace(/\r\n/g, '\n')).toBe(
				expectedOutput(join(here, file.replace(/\.ts$/, '.output.txt'))),
			);
		});
	}
});
