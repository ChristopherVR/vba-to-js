// Golden files: representative VBA modules (`__golden__/*.bas|cls`) and the TypeScript they
// translate to (`*.ts.txt`, kept as text so the type checker does not compile them). Run with
// UPDATE_GOLDEN=1 to rewrite the expected output after a deliberate change, then review the diff.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { translateModules } from './index';

const DIR = fileURLToPath(new URL('./__golden__/', import.meta.url));
const inputs = readdirSync(DIR)
	.filter((f) => /\.(bas|cls)$/.test(f))
	.sort()
	.map((f) => {
		const source = readFileSync(join(DIR, f), 'utf8').replace(/\r?\n/g, '\r\n');
		const name = /Attribute VB_Name = "([^"]+)"/.exec(source)?.[1] ?? f.replace(/\..*$/, '');
		return {
			file: f,
			name,
			kind: f.endsWith('.cls') ? ('class' as const) : ('standard' as const),
			source,
		};
	});

describe('golden translations', () => {
	const result = translateModules(inputs);
	for (const input of inputs) {
		it(input.file, () => {
			const module = result.modules.find((m) => m.name === input.name);
			expect(module).toBeDefined();
			const diagnostics = (module?.diagnostics ?? []).map(
				(d) =>
					`// ${d.severity} ${d.code} ${d.span.start.line}:${d.span.start.column} ${d.message}`,
			);
			const actual = [module?.code ?? '', ...diagnostics].join('\n').trimEnd() + '\n';
			const expectedFile = join(DIR, `${input.file.replace(/\.(bas|cls)$/, '')}.ts.txt`);
			if (process.env.UPDATE_GOLDEN || !existsSync(expectedFile))
				writeFileSync(expectedFile, actual);
			expect(actual).toBe(readFileSync(expectedFile, 'utf8'));
		});
	}
});
