import { afterEach, describe, expect, it } from 'vitest';
import { compileToSource } from './compile';
import { SandboxValidator } from '../load/validator';
import { printed, runVba } from '../test-support/run-vba';

// VBA names that are dangerous as JavaScript identifiers or property keys.
const HOSTILE = [
	'constructor',
	'prototype',
	'eval',
	'globalThis',
	'Function',
	'process',
	'require',
	'window',
	'self',
	'arguments',
	'import',
	'this',
	'undefined',
	'Object',
	'toString',
	'valueOf',
	'hasOwnProperty',
];

const g = globalThis as unknown as Record<string, unknown>;

describe('sandbox: hostile VBA names and text', () => {
	afterEach(() => {
		delete g.__vbaEscaped;
	});

	it('mangles every hostile name used as variable, procedure, parameter, field and type', async () => {
		const names = HOSTILE.filter((n) => !['this', 'import', 'undefined'].includes(n));
		const decls = names.map((n) => `Dim [${n}] As Long`).join('\n');
		const uses = names.map((n, i) => `[${n}] = ${i}: Debug.Print [${n}];`).join('\n');
		const procs = names
			.map(
				(n) =>
					`Function [${n}_f](ByVal [${n}] As Long) As Long\n[${n}_f] = [${n}] + 1\nEnd Function`,
			)
			.join('\n');
		const src = `Type T\n  [constructor] As Long\n  [__proto__] As String\nEnd Type\n${procs}\nSub Main()\n${decls}\nDim t As T\nt.[constructor] = 7\nt.[__proto__] = "p"\n${uses}\nDebug.Print\nDebug.Print [constructor_f](41); t.[constructor]; t.[__proto__]\nEnd Sub`;
		const out = compileToSource({ modules: [{ name: 'Module1', kind: 'standard', source: src }] });
		expect(out.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
		expect(() => new SandboxValidator().validate(out.source)).not.toThrow();
		for (const n of names) expect(out.source).not.toMatch(new RegExp(`[^_a-z$"]${n}[^_a-z0-9"]`));
		const lines = await printed(src);
		expect(lines.at(-1)).toBe(' 42  7 p');
	});

	it('keeps string literals inert', async () => {
		const evil = '"); globalThis.__vbaEscaped = 1; (" */ \u0041 ${x}`';
		const src = `Sub Main()\nDebug.Print "${evil.replace(/"/g, '""')}"\nEnd Sub`;
		const lines = await printed(src);
		expect(lines).toEqual([evil]);
		expect(g.__vbaEscaped).toBeUndefined();
	});

	it('cannot reach JavaScript globals through undeclared names', async () => {
		g.__vbaEscaped = 'sentinel';
		for (const name of ['globalThis', 'process', 'require', 'Function', 'eval', '__vbaEscaped']) {
			const r = await runVba(`Sub Main()\nDebug.Print ${name}\nEnd Sub`);
			// An undeclared name is an Empty Variant (no Option Explicit), never the JS global.
			expect(r.output.join('')).not.toContain('sentinel');
			expect(r.output.join('')).not.toMatch(/function|object/i);
		}
	});

	it('cannot reach JavaScript objects through CallByName or late binding', async () => {
		const src = `Sub Main()
On Error Resume Next
Dim c As Object: Set c = New Collection
Debug.Print CallByName(c, "constructor", VbGet)
Debug.Print Err.Number
Err.Clear
Debug.Print c.constructor
Debug.Print Err.Number
End Sub`;
		const lines = await printed(src);
		expect(lines.filter((l) => /^\s*\d+\s*$/.test(l)).every((l) => Number(l) !== 0)).toBe(true);
		expect(lines.join('')).not.toMatch(/function|native code/i);
	});

	it('refuses generated text that reaches outside the facade', () => {
		const v = new SandboxValidator();
		for (const bad of [
			'globalThis.x = 1;',
			'$.constructor.constructor("return this")();',
			'$["constructor"];',
			'let v_a = this;',
			'import("x");',
			'let v_a = new $.E();',
			'let v_a = `x`;',
			'/* */',
		]) {
			expect(() => v.validate(bad), bad).toThrow();
		}
	});
});
