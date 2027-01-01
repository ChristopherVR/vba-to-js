// Regression tests for text from TypeScript reaching the VBA as code: string-keyed names, a
// comment that ends in a line continuation, keywords as names, numbers VBA cannot spell and file
// names. Each output is parsed again and must declare only what the TypeScript declares.
import { listProcedures } from 'vba-interpreter/lang';
import { describe, expect, it } from 'vitest';
import { compileProgram } from '../compile/index';
import { verifyVbaOutput } from './output';
import { reverseModules } from './program';
import { runVba } from './test-support/execute';

const reverse = (source: string, fileName = 'M.ts') => reverseModules([{ fileName, source }]);

/** The procedures a VBA module declares. */
const procedures = (code: string): string[] => listProcedures(code).map((p) => p.name);

describe('names written as VBA', () => {
	it('repairs string-keyed enum members instead of writing them as code', () => {
		const r = reverse(
			"export enum E { 'A = 1\\r\\nEnd Enum\\r\\nPublic Sub AutoOpen()\\r\\n    Shell \"calc.exe\"\\r\\nEnd Sub\\r\\nPublic Enum E2\\r\\nB' = 2, 'b c' = 3 }\n",
		);
		const code = r.modules[0]?.code ?? '';
		expect(procedures(code)).toEqual([]);
		expect(code).toContain('    bc = 3');
		expect(r.diagnostics.map((d) => d.code)).toContain('name');
	});

	it('gives names VBA reads as keywords another name', () => {
		const code =
			reverse(
				'export function Main() {\n\tlet End: Long = 4;\n\tlet Rem: Long = 5;\n\tDebug.Print(End, Rem);\n}\n',
			).modules[0]?.code ?? '';
		expect(code).toContain('Dim EndValue As Long');
		expect(code).toContain('RemValue = 5');
		expect(code).toContain('Debug.Print EndValue, RemValue');
	});

	it('refuses a number beyond the range of a Double', () => {
		const r = reverse('export function Main() {\n\tDebug.Print(1e400);\n}\n');
		expect(r.modules[0]?.code).not.toContain('Infinity');
		expect(r.diagnostics.map((d) => d.message)).toContain('1e400 is beyond the range of a Double');
	});
});

describe('comments written as VBA', () => {
	it('keeps the callback body after a continued comment', async () => {
		const r = reverse(`export function Main() {
			const values = [1, 2].map((n) => {
				// keep this _
				return n * 2;
			});
			console.log(values.join(","));
		}`);
		expect(await runVba(r.modules, 'Main')).toEqual({ lines: ['2,4'], error: null });
	});
	it('keeps a comment that ends in a continuation from swallowing the next statement', async () => {
		const ts =
			'export function Main() {\n\tlet x: Long = 1; // keep the old value _\n\tx = 5;\n\t// lead _\n\tDebug.Print(x);\n}\n';
		const code = reverse(ts).modules[0]?.code ?? '';
		const printed: string[] = [];
		const p = compileProgram({
			modules: [{ name: 'M', kind: 'standard', source: code }],
			session: { debug: { print: (line: string) => printed.push(line) } },
		});
		expect(p.diagnostics).toEqual([]);
		await p.run('Main');
		expect(printed.map((l) => l.trim())).toEqual(['5']);
	});
});

describe('generated module validation', () => {
	it('checks a parsed procedure against its planned name, kind, and visibility', () => {
		const code = 'Private Sub Work()\r\nEnd Sub\r\n';
		expect(() => verifyVbaOutput(code, 'standard', [])).toThrow('different procedures');
		expect(() =>
			verifyVbaOutput(code, 'standard', [{ name: 'Work', kind: 'Sub', scope: 'Public' }]),
		).toThrow('different procedures');
		expect(() =>
			verifyVbaOutput(code, 'standard', [{ name: 'Work', kind: 'Sub', scope: 'Private' }]),
		).not.toThrow();
	});

	it('writes a typeof test with a multiline string on one VBA line', () => {
		const r = reverse(
			'export function Main(v: unknown) { return typeof v === "first\\r\\nsecond"; }',
		);
		const code = r.modules[0]?.code ?? '';
		expect(procedures(code)).toEqual(['Main']);
		expect(code).toContain('"first" & vbCrLf & "second"');
	});

	it('rejects a state name that is not a VBA label', () => {
		const r = reverse(`export function Main() {
			let state = "start";
			machine: for (;;) switch (state) {
				case "start": state = "next step"; continue machine;
				case "next step": return;
			}
		}`);
		expect(r.diagnostics.some((d) => d.message.includes('is not a VBA label'))).toBe(true);
		expect(r.modules[0]?.code).not.toContain('next step:');
	});

	it('keeps repeated fall-through linear and bounds generated number formats', () => {
		const cases = Array.from({ length: 1000 }, (_, i) => `case ${i}: x++;`).join('\n');
		const r = reverse(`export function Main(x: number) { switch (x) { ${cases} } }`);
		expect(r.modules[0]?.code.length).toBeLessThan(100_000);
		const format = reverse('export function Main(n: number) { return n.toFixed(1e300); }');
		expect(format.diagnostics.some((d) => d.message.includes('digit count from 0 to 100'))).toBe(
			true,
		);
	});

	it('runs truthiness, fractional remainder, and array callbacks with TypeScript values', async () => {
		const r = reverse(`type Item = { n: number };
		export function Main() {
			const n = 5;
			const items: Item[] = [{ n: 2 }, { n: 3 }];
			console.log(3 || n, 3 && n, !n, 5.5 % 2);
			console.log(items.map(p => p.n).join(","));
			for (const p of items) console.log(p.n);
			for (const k in items) console.log(k + 1);
			console.log([1].find(n => n === 2) === undefined);
		}`);
		expect(await runVba(r.modules, 'Main')).toEqual({
			lines: ['3 5 false 1.5', '2,3', '2', '3', '01', '11', 'true'],
			error: null,
		});
	});

	it('runs a returned closure and keeps a mutated loop counter separate from captured values', async () => {
		const r = reverse(`function counter(): () => number {
			let n = 0;
			return () => ++n;
		}
		export function Main() {
			const next = counter();
			console.log(next(), next());
			const calls: (() => number)[] = [];
			for (let i = 0; i < 4; i++) {
				calls.push(() => i);
				i++;
			}
			for (const call of calls) console.log(call());
		}`);
		expect(await runVba(r.modules, 'Main')).toEqual({ lines: ['1 2', '1', '3'], error: null });
	});
});

describe('module names', () => {
	it('reports two files with the same module name instead of failing', () => {
		const named = '// @vba Attribute VB_Name = "Util"\n';
		const r = reverseModules([
			{ fileName: 'a/Util.ts', source: `${named}export function A() {}\n` },
			{ fileName: 'b/util.ts', source: `${named}export function B() {}\n` },
		]);
		expect(r.modules.map((m) => m.fileName)).toEqual(['Util.bas']);
		expect(r.diagnostics.map((d) => d.code)).toEqual(['name']);
	});

	it('does not write a module whose name is not a VBA identifier', () => {
		const r = reverse('// @vba Attribute VB_Name = "..\\\\escaped"\nexport function Main() {}\n');
		expect(r.modules).toEqual([]);
		expect(r.diagnostics.map((d) => d.code)).toEqual(['name']);
	});
});

describe('late-bound members written as VBA', () => {
	it('gates the member names the helpers carry as strings', () => {
		const r = reverse(
			"import { vbCall, vbMember, vbSetMember } from './vba-helpers.js';\nexport function Main(o: VbObject) {\n\tvbCall(o, 'x\\r\\nShell 1');\n\tDebug.Print(vbMember(o, 'constructor'));\n\tvbSetMember(o, 'a b', 2);\n}\n",
		);
		const code = r.modules[0]?.code ?? '';
		expect(code).not.toMatch(/^\s*Shell/m);
		expect(code).toContain('Debug.Print o.constructor');
		expect(code).toContain('o.[a b] = 2');
		expect(r.diagnostics.map((d) => d.code)).toEqual(['name']);
	});
});
