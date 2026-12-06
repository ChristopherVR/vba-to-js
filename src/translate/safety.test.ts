// Regression tests for text from a VBA module reaching the TypeScript as code: comments that
// continue or hold line separators, bracketed names, module names. Each output must parse, and
// nothing in it may name `globalThis` (every probe below tries to assign to it).
import { parse } from '@babel/parser';
import { describe, expect, it } from 'vitest';
import { reverseModules } from '../reverse/program';
import { translateModules } from './program';

const LS = '\u2028';
const PS = '\u2029';

/** Parses `code` as TypeScript and returns every identifier name used in it. */
function identifiers(code: string): string[] {
	const ast = parse(code, { sourceType: 'module', plugins: ['typescript'] });
	const names: string[] = [];
	const visit = (n: unknown): void => {
		if (Array.isArray(n)) return n.forEach(visit);
		if (!n || typeof n !== 'object') return;
		const node = n as { type?: string; name?: string };
		if (node.type === 'Identifier' && typeof node.name === 'string') names.push(node.name);
		for (const [k, v] of Object.entries(n)) if (k !== 'loc' && k !== 'extra') visit(v);
	};
	visit(ast.program);
	return names;
}

const translate = (source: string, name = 'M') =>
	translateModules([{ name, kind: 'standard', source }], { sourceMap: false });

/** Translates, checks the output parses with no `globalThis` and no raw separator, returns it. */
function inert(source: string): string {
	const r = translate(source);
	const code = r.modules[0]?.code ?? '';
	expect(code).not.toMatch(/[\u2028\u2029]/);
	expect(identifiers(code)).not.toContain('globalThis');
	return code;
}

describe('comments in the output', () => {
	it('writes each line of a continued comment as a comment', () => {
		const code = inert(`' Helper module _\r\nglobalThis.PWNED = 1\r\nSub Main()\r\nEnd Sub\r\n`);
		expect(code).toContain('// Helper module _\n//globalThis.PWNED = 1\n');
	});

	it('keeps a continued trailing comment from swallowing or adding code', () => {
		const code = inert(
			"Sub Main()\r\n    Dim x As Long\r\n    x = 1 ' note _\r\n    x = 5\r\nEnd Sub\r\n",
		);
		expect(code).toContain('x = 1; // note _\n\t//    x = 5\n');
		expect(code).not.toMatch(/^\s*x = 5/m);
	});

	it('escapes line and paragraph separators in comments and kept lines', () => {
		inert(
			`Sub Main()\r\n    ' a${LS}globalThis.PWNED = 1\r\n    Debug.Print 1 ' b${PS}globalThis.PWNED = 2\r\nEnd Sub\r\n`,
		);
		inert(`Sub Main()\r\n    Rem c${LS}globalThis.PWNED = 3\r\nEnd Sub\r\n`);
		const code = inert(
			`Private Declare PtrSafe Function F Lib "k${LS}globalThis.PWNED=1;//" () As Long\r\nSub Main()\r\n    Attribute Main.VB_Description = "d${LS}globalThis.PWNED=2;//"\r\nEnd Sub\r\n`,
		);
		expect(code).toContain('Lib "k\\u2028globalThis');
	});
});

describe('names in the output', () => {
	it('escapes bracketed names that are not identifiers, and the way back restores them', () => {
		const source =
			'Sub Main()\r\n    Dim [a=globalThis.PWNED=4;let q] As Long\r\n    [a=globalThis.PWNED=4;let q] = 3\r\n    Debug.Print [a=globalThis.PWNED=4;let q]\r\nEnd Sub\r\n';
		const code = inert(source);
		expect(code).toContain('let $$a$3d$globalThis$2e$PWNED$3d$4$3b$let$20$q: Long = 0;');
		const back = reverseModules([{ fileName: 'M.ts', source: code }]).modules[0]?.code ?? '';
		expect(back).toContain('Dim [a=globalThis.PWNED=4;let q] As Long');
	});

	it('escapes or quotes type, field, enum, event, procedure and parameter names', () => {
		const code = inert(
			'Type [T x]\r\n    [a b] As Long\r\nEnd Type\r\nEnum [E e]\r\n    [m=1;globalThis.Q=1;//] = 2\r\nEnd Enum\r\nSub [Do It]([p q] As Long, ByVal r As [T x])\r\nEnd Sub\r\n',
		);
		expect(code).toContain('export interface $$T$20$x {');
		expect(code).toContain("'m=1;globalThis.Q=1;//' = 2,");
		expect(code).toContain('export function $$Do$20$It($$p$20$q: Long, r: $$T$20$x)');
	});

	it('suffixes reserved words and keeps prototype names off object literals', () => {
		const code = inert(
			'Type R\r\n    [__proto__] As Long\r\nEnd Type\r\nSub Main()\r\n    Dim [class] As Long, [this] As Long, [eval] As Long\r\n    [class] = 1: [this] = 2: [eval] = 3\r\nEnd Sub\r\n',
		);
		expect(code).toContain('let class_: Long = 0;');
		expect(code).toContain('let this_: Long = 0;');
		expect(code).toContain('let eval_: Long = 0;');
		expect(code).toContain("return { ['__proto__']: 0 };");
	});

	it('does not translate a module whose name is not an identifier', () => {
		const evil = "Lib';globalThis.PWNED='import';import x from 'data:text/javascript,";
		const r = translateModules([
			{
				name: evil,
				kind: 'standard',
				source: 'Public Function Twice(n As Long) As Long\r\nEnd Function\r\n',
			},
			{ name: 'Module1', kind: 'standard', source: 'Sub Main()\r\nEnd Sub\r\n' },
			{ name: 'module1', kind: 'standard', source: 'Sub Other()\r\nEnd Sub\r\n' },
		]);
		expect(r.modules.map((m) => m.fileName)).toEqual(['Module1.ts']);
		expect(r.diagnostics.filter((d) => d.code === 'name')).toHaveLength(2);
		for (const m of r.modules) expect(m.code).not.toContain('data:');
	});
});

describe('members of objects known at run time', () => {
	it('reads and writes names of JavaScript machinery only through the guarded helpers', () => {
		const code = inert(
			'Sub Main()\r\n    Dim o As Object, v\r\n    Set o = Application\r\n    v = Application.constructor.constructor("return 2")\r\n    o.[__proto__].x = 1\r\n    o.prototype = 2\r\n    CallIt o.constructor\r\nEnd Sub\r\nSub CallIt(f)\r\nEnd Sub\r\n',
		);
		expect(code).toContain(
			"vbMember(vbMember(host.Application, 'constructor'), 'constructor')('return 2')",
		);
		expect(code).toContain("vbMember(o, '__proto__').x = 1;");
		expect(code).toContain("vbSetMember(o, 'prototype', 2);");
		expect(code).toContain("CallIt(vbMember(o, 'constructor'));");
		expect(code).not.toMatch(/\.(?:constructor|__proto__|prototype)\b/);
	});
});

describe('library functions over the platform', () => {
	it('translates Dir and CurDir in both helper modes, declared and bundled', () => {
		const source =
			'Sub Main()\r\n    Debug.Print Dir("*.txt"), Dir$(), CurDir, CurDir$("C")\r\nEnd Sub\r\n';
		for (const helpers of ['standalone', 'import'] as const) {
			const r = translateModules([{ name: 'M', kind: 'standard', source }], { helpers });
			const code = r.modules[0]?.code ?? '';
			expect(r.diagnostics).toEqual([]);
			expect(code).toMatch(/import \{[^}]*\bDir\b/);
			expect(code).toMatch(/import \{[^}]*\bCurDir\b/);
			if (helpers === 'standalone') {
				const dts = r.support.find((f) => f.fileName === 'vba-helpers.d.ts')?.code ?? '';
				expect(dts).toMatch(/export \{[^}]*\bDir\b/);
			}
		}
	});

	it('writes declarations for just what the project imports', () => {
		const r = translateModules([
			{
				name: 'M',
				kind: 'standard',
				source: 'Function F(s As String) As Long\r\n    F = Len(s)\r\nEnd Function\r\n',
			},
		]);
		const dts = r.support.find((f) => f.fileName === 'vba-helpers.d.ts')?.code ?? '';
		expect(dts).toMatch(/export \{[^}]*\bLen\b/);
		expect(dts).toMatch(/export \{[^}]*\bLong\b/);
		expect(dts).not.toMatch(/\bdeclare function Mid\b/);
	});
});
