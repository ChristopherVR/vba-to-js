// The playground's engine and samples: every sample module (docs/examples/vba/<name>.bas) prints
// what its output file records, with the compiler and with the interpreter, so the playground's
// comparison starts from code both executors agree on.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { analyze, runMacro } from '../.vitepress/theme/playground/engine';
import { readShareHash, shareHash } from '../.vitepress/theme/playground/share';

const dir = fileURLToPath(new URL('./vba/', import.meta.url));
const read = (file: string): string => readFileSync(join(dir, file), 'utf8').replace(/\r\n/g, '\n');
const samples = readdirSync(dir)
	.filter((f) => f.endsWith('.bas'))
	.sort();

describe('playground', () => {
	it('has samples', () => {
		expect(samples.length).toBeGreaterThan(2);
	});

	for (const file of samples) {
		const source = read(file);
		const expected = read(file.replace(/\.bas$/, '.output.txt')).replace(/\n$/, '');

		it(`compiles ${file} with no problems and lists Main`, () => {
			const analysis = analyze(source);
			expect(analysis.problems).toEqual([]);
			expect(analysis.macros).toContainEqual({ name: 'Main', canRun: true });
			expect(analysis.javascript).toContain('function p_module1_main_sub');
		});

		it(`translates ${file} to TypeScript and back with no problems`, () => {
			const { typescript, reversed } = analyze(source);
			expect(typescript.problems).toEqual([]);
			expect(typescript.code).toContain('export function Main()');
			expect(reversed.problems).toEqual([]);
			expect(reversed.code).toContain('Sub Main()');
		});

		for (const executor of ['compiled', 'interpreted'] as const) {
			it(`runs ${file} ${executor} to its recorded output`, async () => {
				const outcome = await runMacro(source, 'Main', executor);
				expect(outcome.detail).toBe('');
				expect(outcome.status).toBe('completed');
				expect(outcome.printed.join('\n')).toBe(expected);
				expect(outcome.steps).toBeGreaterThan(0);
			});
		}
	}

	it('reports a compile error and refuses to run', async () => {
		const broken = 'Sub Oops()\n    If True Then\nEnd Sub\n';
		expect(analyze(broken).problems).toEqual([
			expect.objectContaining({ line: 2, message: 'Block If without End If', severity: 'error' }),
		]);
		expect((await runMacro(broken, 'Oops', 'compiled')).status).toBe('compile');
	});

	it('stops a runaway loop at a limit with both executors', async () => {
		const forever = 'Sub Forever()\n    Do: Loop\nEnd Sub\n';
		for (const executor of ['compiled', 'interpreted'] as const) {
			expect((await runMacro(forever, 'Forever', executor)).status).toBe('limit');
		}
	}, 60_000);

	it('carries code in a link hash', () => {
		const source = 'Sub Main()\n    Debug.Print "été"\nEnd Sub\n';
		expect(readShareHash(shareHash(source, 'Main'))).toEqual({ source, macro: 'Main' });
	});
});
