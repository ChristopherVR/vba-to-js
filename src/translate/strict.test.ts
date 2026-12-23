// The TypeScript of every program in `__parity__` type-checks under the compiler's strict settings
// and the ones a project may add to them.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { translateModules } from './index';
import { PROGRAMS, TRANSLATED_PROGRAMS } from './test-support/programs';

const HELPERS = fileURLToPath(new URL('../helpers/index', import.meta.url)).replace(/\\/g, '/');
const TSC = join(
	dirname(createRequire(import.meta.url).resolve('typescript/package.json')),
	'bin/tsc',
);

const compilerOptions = {
	target: 'ES2022',
	lib: ['ES2022'],
	module: 'ESNext',
	moduleResolution: 'Bundler',
	types: [],
	noEmit: true,
	skipLibCheck: true,
	strict: true,
	noUncheckedIndexedAccess: true,
	exactOptionalPropertyTypes: true,
	verbatimModuleSyntax: true,
	isolatedModules: true,
	noImplicitOverride: true,
	noImplicitReturns: true,
	noFallthroughCasesInSwitch: true,
};

describe('strict TypeScript', () => {
	it.each([false, true])('type-checks, async: %s', { timeout: 120_000 }, (async) => {
		const root = mkdtempSync(join(tmpdir(), 'vba-to-js-strict-'));
		try {
			const names = [...PROGRAMS, ...TRANSLATED_PROGRAMS].map((program, i) => {
				const { modules } = translateModules(program.modules, {
					async,
					helpersImport: HELPERS,
					sourceMap: false,
				});
				const folder = join(root, String(i));
				mkdirSync(folder);
				for (const m of modules) writeFileSync(join(folder, m.fileName), m.code);
				writeFileSync(join(folder, 'host.ts'), 'export const host: any = {};\n');
				return program.name;
			});
			writeFileSync(
				join(root, 'tsconfig.json'),
				JSON.stringify({ compilerOptions, include: ['*/*.ts'] }),
			);
			let errors = '';
			try {
				execFileSync(process.execPath, [TSC, '-p', root, '--pretty', 'false'], { cwd: root });
			} catch (e) {
				errors = String((e as { stdout?: unknown }).stdout);
			}
			expect(
				errors
					.split('\n')
					.filter((line) => line.includes('error TS'))
					.map((line) => line.replace(/^(\d+)/, (_, i: string) => names[Number(i)] ?? i)),
			).toEqual([]);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
});
