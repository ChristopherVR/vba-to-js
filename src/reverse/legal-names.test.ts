// Names Office refuses to have declared. Which ones was recorded in Excel: every VBA keyword, in
// brackets or not, and the members every COM object has.
import { describe, expect, it } from 'vitest';
import { reverseModules } from './index';

const write = (source: string) => {
	const { modules, diagnostics } = reverseModules([{ fileName: 'M.ts', source }]);
	return {
		code: modules.map((m) => m.code).join('\n'),
		errors: diagnostics.filter((d) => d.severity === 'error').map((d) => d.message),
		warnings: diagnostics.map((d) => d.message).join('\n'),
	};
};

describe('names Office refuses', () => {
	it('gives a variable or parameter named like a keyword another name', () => {
		const { code, warnings } = write(
			'export function span(from: number, to: number): number {\n\tconst date = to - from;\n\treturn date;\n}\n',
		);
		expect(code).toContain('ByVal toValue As Double');
		expect(code).toContain('toValue - from');
		expect(code).toContain('span = dateValue');
		expect(code).not.toMatch(/\[/);
		expect(warnings).toContain('Visual Basic refuses to as the name');
	});

	it('gives a member the same name where it is declared and used', () => {
		const { code } = write(
			'export class Box {\n\tget(): number {\n\t\treturn 1;\n\t}\n\trelease(): number {\n\t\treturn this.get();\n\t}\n}\nexport function use(b: Box): number {\n\treturn b.get() + b.release();\n}\n',
		);
		expect(code).toContain('Public Function getValue() As Double');
		expect(code).toContain('Public Function releaseValue() As Double');
		expect(code).toContain('use = b.getValue + b.releaseValue');
	});

	it('leaves text, keys and the methods of a Map alone', () => {
		const { code } = write(
			"export function f(m: Map<string, number>): string {\n\tconst o = { get: 'the [get] of' };\n\treturn o.get + m.get('to');\n}\n",
		);
		expect(code).toContain('"the [get] of"');
		expect(code).toContain('"get"');
		expect(code).toContain('"to"');
	});
});

describe('patterns VBScript.RegExp has no form for', () => {
	it.each([
		['/(?<=a)b/', 'lookbehind'],
		['/a/y', 'y flag'],
		['/\\p{L}/u', 'Unicode property'],
		['/\\u{1F600}/u', 'code point'],
	])('%s', (pattern, reason) => {
		const { errors } = write(
			`export function f(s: string): boolean {\n\treturn ${pattern}.test(s);\n}\n`,
		);
		expect(errors.join('\n')).toContain(reason);
	});

	it('refuses the position of a match and exec that goes on', () => {
		const { errors } = write(
			'const r = /a/g;\nexport function f(s: string): number {\n\tconst m = r.exec(s);\n\treturn /b/.exec(s)!.index;\n}\n',
		);
		expect(errors.join('\n')).toMatch(/goes on after the last match[^]*index of a match/);
	});
});
