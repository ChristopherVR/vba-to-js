// The reverse translator on its own: the golden translations written back as VBA (each must give
// the original module back, exactly or equivalently), a hand-written TypeScript module in the
// documented subset, and diagnostics with their TypeScript span for what is outside it. Run with
// UPDATE_GOLDEN=1 to rewrite the expected VBA after a deliberate change, then review the diff.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { translateModules } from '../translate/index';
import { reverseModule, reverseModules } from './index';
import { closeness } from './test-support/vba-compare';

const DIR = fileURLToPath(new URL('./__golden__/', import.meta.url));
const TRANSLATED = fileURLToPath(new URL('../translate/__golden__/', import.meta.url));

/** Compares `actual` with a golden file, writing it when asked or missing. */
function golden(file: string, actual: string): void {
	const path = join(DIR, file);
	if (process.env.UPDATE_GOLDEN || !existsSync(path)) writeFileSync(path, actual);
	expect(actual).toBe(readFileSync(path, 'utf8'));
}

const lf = (s: string): string => s.replace(/\r\n/g, '\n');

describe('golden translations written back', () => {
	const inputs = readdirSync(TRANSLATED)
		.filter((f) => /\.(bas|cls)$/.test(f))
		.sort()
		.map((f) => {
			const source = readFileSync(join(TRANSLATED, f), 'utf8').replace(/\r?\n/g, '\r\n');
			const name = /Attribute VB_Name = "([^"]+)"/.exec(source)?.[1] ?? f.replace(/\..*$/, '');
			return {
				file: f,
				name,
				kind: f.endsWith('.cls') ? ('class' as const) : ('standard' as const),
				source,
			};
		});
	const ts = translateModules(inputs);
	const back = reverseModules(ts.modules.map((m) => ({ fileName: m.fileName, source: m.code })));
	for (const input of inputs) {
		it(input.file, () => {
			const module = back.modules.find((m) => m.name === input.name);
			expect(module?.diagnostics).toEqual([]);
			expect(closeness(input.source, module?.code ?? '')).not.toBe('different');
			golden(`${input.file}.txt`, lf(module?.code ?? ''));
		});
	}
});

describe('hand-written TypeScript', () => {
	it('reads the documented subset', () => {
		const source = readFileSync(join(DIR, 'handwritten.ts.txt'), 'utf8');
		const module = reverseModule({ fileName: 'Shapes.ts', source });
		expect(module.diagnostics).toEqual([]);
		expect(module.kind).toBe('standard');
		golden('handwritten.bas.txt', lf(module.code));
	});

	it('reads a class with accessors as a class module', () => {
		const source = readFileSync(join(DIR, 'Account.ts.txt'), 'utf8');
		const module = reverseModule({ fileName: 'Account.ts', source });
		expect(module.diagnostics).toEqual([]);
		expect(module.kind).toBe('class');
		golden('Account.cls.txt', lf(module.code));
	});

	it('writes a class beside other declarations as a class module of its own', () => {
		const result = reverseModules([
			{ fileName: 'Mixed.ts', source: 'export function f(): void {}\nexport class C {}\n' },
		]);
		expect(result.modules.map((m) => m.fileName)).toEqual(['Mixed.bas', 'C.cls']);
		expect(result.diagnostics.map((d) => `${d.severity} ${d.code} ${d.span.start.line}`)).toEqual([
			'warning substitute 2',
		]);
	});

	it('names a lone class module after the class', () => {
		const module = reverseModule({
			fileName: 'whatever.ts',
			source: 'export class Point {\n\tX: number = 0;\n\tY: number = 0;\n}\n',
		});
		expect(module).toMatchObject({ name: 'Point', fileName: 'Point.cls', kind: 'class' });
		expect(module.code).toContain('Public X As Double');
	});

	it('writes a substitute, with a warning at its TypeScript span, where VBA has no form', () => {
		const source = [
			'export function f(o: object): void {',
			'\tfor (const k in o) {',
			'\t\tconsole.log(k);',
			'\t}',
			'\tconst g = async () => 1;',
			'}',
			'',
		].join('\n');
		const module = reverseModule({ fileName: 'Odd.ts', source });
		const found = module.diagnostics.map(
			(d) => `${d.severity} ${d.code} ${d.span.start.line}:${d.span.start.column}`,
		);
		expect(found).toContain('warning substitute 2:2');
		expect(found).toContain('warning substitute 5:12');
		expect(module.diagnostics.every((d) => d.module === 'Odd.ts' && d.severity === 'warning')).toBe(
			true,
		);
		expect(module.code).toContain('For Each k In TsSupport.KeysOf(o)');
	});

	it('refuses what has no VBA form, saying why and what to write instead', () => {
		const cases: [string, RegExp][] = [
			[
				'export function* g(): Generator<number> {\n\twhile (true) yield arguments.length;\n}\n',
				/arguments has no VBA form in a generator/,
			],
			['export function f(s: string): void {\n\teval(s);\n}\n', /made at run time has none/],
			['export function f(): void {\n\tconst s = Symbol.iterator;\n}\n', /Symbol has no VBA form/],
			[
				'export function f(o: object): void {\n\tconst p = new Proxy(o, { apply: 1 });\n}\n',
				/Proxy has no/,
			],
			['export function f(o: object): void {\n\tReflect.getPrototypeOf(o);\n}\n', /Reflect has no/],
			["export async function f(): Promise<void> {\n\tawait import('./x');\n}\n", /dynamic import/],
			[
				"import { d } from './d';\n@d\nexport class C {}\n",
				/decorator has no VBA form here, as d is not a function of the program/,
			],
			[
				'export function f(): void {\n\tconst o: Record<string, number> = { get a() { return 1; } };\n}\n',
				/getter or setter/,
			],
		];
		for (const [source, reason] of cases) {
			const result = reverseModules([{ fileName: 'Refused.ts', source }]);
			const errors = result.diagnostics.filter((d) => d.severity === 'error');
			expect(errors.map((d) => d.message).join('\n')).toMatch(reason);
			// Each reason says what to write instead, after a colon.
			for (const e of errors) expect(e.message).toMatch(/: \S/);
		}
	});

	it('reports a TypeScript syntax error instead of writing VBA for it', () => {
		const module = reverseModule({ fileName: 'Bad.ts', source: 'export function (' });
		expect(module.diagnostics[0]).toMatchObject({ code: 'parse', severity: 'error' });
	});
});
