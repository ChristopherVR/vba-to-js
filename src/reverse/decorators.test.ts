// Decorators applied by the reverse translator, one program per file in __decorators__. The test
// runner's own compiler leaves standard decorators in place, which no engine runs yet, so the
// TypeScript side is what `tsc` makes of the program. Otherwise as substitutes.test.ts.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { reverseModules } from './index';
import { runTypeScript, runVba } from './test-support/execute';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '__decorators__');
const PROGRAMS = readdirSync(DIR).filter((f) => f.endsWith('.ts'));
const lf = (s: string): string => s.replace(/\r\n/g, '\n');

let out = '';
beforeAll(() => {
	out = mkdtempSync(join(tmpdir(), 'vba-to-js-decorators-'));
	const manifest = createRequire(import.meta.url).resolve('typescript/package.json');
	const tsc = join(dirname(manifest), 'lib', 'tsc.js');
	const flags = ['--ignoreConfig', '--noCheck', '--target', 'es2022', '--module', 'es2022'];
	const files = PROGRAMS.map((f) => join(DIR, f));
	execFileSync(process.execPath, [tsc, ...flags, '--outDir', out, ...files], {
		env: { ...process.env, NODE_OPTIONS: '' },
	});
}, 60_000);
afterAll(() => rmSync(out, { recursive: true, force: true }));

describe('decorators', () => {
	for (const file of PROGRAMS) {
		const name = file.replace(/\.ts$/, '');
		const source = readFileSync(join(DIR, file), 'utf8');
		const { modules, diagnostics } = reverseModules([{ fileName: file, source }]);

		it(`${name}: writes the expected VBA`, () => {
			const path = join(DIR, `${name}.vba.txt`);
			const text = `${modules.map((m) => `' ==== ${m.fileName}\n${lf(m.code).trimEnd()}`).join('\n')}\n`;
			if (process.env.UPDATE_GOLDEN) writeFileSync(path, text);
			expect(text).toBe(lf(readFileSync(path, 'utf8')));
			expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
		});

		it(`${name}: prints what the TypeScript prints`, { timeout: 60_000 }, async () => {
			const js = readFileSync(join(out, `${name}.js`), 'utf8');
			const program = (await import(`data:text/javascript,${encodeURIComponent(js)}`)) as {
				main: () => unknown;
			};
			expect(await runVba(modules, `${name}.main`)).toEqual(await runTypeScript(program.main));
		});
	}

	it('refuses a decorator whose effect a run decides', () => {
		const refused: [string, RegExp][] = [
			['(target: any, key: string, descriptor: any) => descriptor', /third parameter/],
			['(target: any, context: any) => target.bind(null)', /not written there as a function/],
			['(target: any, context: any) => { context.metadata.x = 1; }', /context.metadata has no/],
			['(target: any, context: any) => { all.set(context.name, target); }', /as a value/],
			['(target: any, context: any) => { if (all.size) return () => 1; }', /depends on more/],
			['(target: any, context: any) => () => { all.set(target, 1); }', /as a value/],
		];
		for (const [decorator, reason] of refused) {
			const source = `const all = new Map<any, any>();\nconst d = ${decorator};\nclass A {\n\t@d m(): number { return 1; }\n}\nexport function main(): void {\n\tconsole.log(new A().m());\n}\n`;
			const { diagnostics } = reverseModules([{ fileName: 'Refused.ts', source }]);
			const [error] = diagnostics.filter((d) => d.severity === 'error');
			expect(error?.message).toMatch(/^A decorator has no VBA form here/);
			expect(error?.message).toMatch(reason);
			expect(error?.span.start.line).toBe(4);
		}
	});

	it('takes along what a decorator of another file uses', () => {
		const { modules, diagnostics } = reverseModules([
			{
				fileName: 'Marks.ts',
				source:
					"const mark = '*';\nexport const starred = (target: any, _c: any) => function (this: any): string {\n\treturn mark + target.call(this) + mark;\n};\n",
			},
			{
				fileName: 'Uses.ts',
				source:
					"import { starred } from './Marks';\nclass A {\n\t@starred name(): string { return 'a'; }\n}\nexport function main(): void {\n\tconsole.log(new A().name());\n}\n",
			},
		]);
		expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
		const code = modules.map((m) => m.code).join('\n');
		expect(code).toMatch(/name = Marks\.mark & nameOriginal & Marks\.mark/);
	});
});
