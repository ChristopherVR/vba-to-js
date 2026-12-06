// Regression tests for text from TypeScript reaching the VBA as code: string-keyed names, a
// comment that ends in a line continuation, keywords as names, numbers VBA cannot spell and file
// names. Each output is parsed again and must declare only what the TypeScript declares.
import { listProcedures } from 'vba-interpreter/lang';
import { describe, expect, it } from 'vitest';
import { compileProgram } from '../compile/index';
import { reverseModules } from './program';

const reverse = (source: string, fileName = 'M.ts') => reverseModules([{ fileName, source }]);

/** The procedures a VBA module declares. */
const procedures = (code: string): string[] => listProcedures(code).map((p) => p.name);

describe('names written as VBA', () => {
	it('brackets and repairs string-keyed enum members instead of writing them as code', () => {
		const r = reverse(
			"export enum E { 'A = 1\\r\\nEnd Enum\\r\\nPublic Sub AutoOpen()\\r\\n    Shell \"calc.exe\"\\r\\nEnd Sub\\r\\nPublic Enum E2\\r\\nB' = 2, 'b c' = 3 }\n",
		);
		const code = r.modules[0]?.code ?? '';
		expect(procedures(code)).toEqual([]);
		expect(code).toContain('    [b c] = 3');
		expect(r.diagnostics.map((d) => d.code)).toContain('name');
	});

	it('brackets names VBA reads as keywords', () => {
		const code =
			reverse(
				'export function Main() {\n\tlet End: Long = 4;\n\tlet Rem: Long = 5;\n\tDebug.Print(End, Rem);\n}\n',
			).modules[0]?.code ?? '';
		expect(code).toContain('Dim [End] As Long');
		expect(code).toContain('[Rem] = 5');
		expect(code).toContain('Debug.Print [End], [Rem]');
	});

	it('refuses a number beyond the range of a Double', () => {
		const r = reverse('export function Main() {\n\tDebug.Print(1e400);\n}\n');
		expect(r.modules[0]?.code).not.toContain('Infinity');
		expect(r.diagnostics.map((d) => d.message)).toContain('1e400 is beyond the range of a Double');
	});
});

describe('comments written as VBA', () => {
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

describe('module names', () => {
	it('reports two files with the same module name instead of failing', () => {
		const r = reverseModules([
			{ fileName: 'a/Util.ts', source: 'export function A() {}\n' },
			{ fileName: 'b/util.ts', source: 'export function B() {}\n' },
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
