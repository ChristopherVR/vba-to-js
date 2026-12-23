// The translator never throws, whatever the source: a construct it cannot translate becomes a
// diagnostic with its span. Names that have no value (`Debug.Foo`) are reported like the compiler
// reports them. `robust-mutated-1` to `robust-mutated-4` do the same with modules mutated at random.
import { parse } from '@babel/parser';
import { describe, expect, it } from 'vitest';
import { reverseModules } from '../reverse/index';
import { translateModules } from './program';

const one = (body: string) =>
	translateModules(
		[
			{
				name: 'M',
				kind: 'standard',
				source: `Sub Main()\r\n    Dim v\r\n    ${body}\r\nEnd Sub\r\n`,
			},
		],
		{ sourceMap: false },
	);

describe('names that have no value', () => {
	it.each([
		['v = Debug.constructor', 'Method or data member not found: constructor'],
		['v = Debug.Foo', 'Method or data member not found: Foo'],
		['Debug.Foo', 'Debug.Foo is not a procedure that can be called'],
		['Debug.Foo = 1', 'Method or data member not found: Foo'],
		['v = Debug.Foo(1)', 'Method or data member not found: Foo'],
		['v = Debug', 'Debug is not a value'],
	])('%s is reported, not written as undefined.Foo', (line, message) => {
		const r = one(line);
		expect(r.diagnostics.map((d) => d.message).join('\n')).toContain(message);
		expect(r.diagnostics.every((d) => d.span !== undefined)).toBe(true);
		const code = r.modules[0]?.code ?? '';
		expect(code).toContain('notTranslated(');
		expect(code).not.toContain('undefined.');
		expect(() => parse(code, { sourceType: 'module', plugins: ['typescript'] })).not.toThrow();
	});

	it('reports a member Err does not have', () => {
		const r = one('v = Err.constructor');
		expect(r.diagnostics.map((d) => d.message)).toEqual([
			'Method or data member not found: constructor',
		]);
		expect(r.modules[0]?.code).toContain(`notTranslated('Err.constructor')`);
	});

	it('guards a late-bound constructor without refusing the module', () => {
		const r = one(
			'Dim o As Object: Set o = Err\r\n    v = o.constructor\r\n    o.Constructor 1\r\n    Debug.Print Err.Number',
		);
		expect(r.diagnostics).toEqual([]);
		const code = r.modules[0]?.code ?? '';
		expect(code).toContain(`vbMember(o, 'constructor')`);
		expect(code).toContain(`vbInvoke(o, 'Constructor', `);
		expect(code).toContain('Err.Number');
	});
});

describe('file statements', () => {
	it.each([
		'Seek #1, 3',
		'Line Input #1, v',
		'Width #1, 5',
		'Print #1, v; 2',
		'Get #1, 2, v',
		'Close #1',
	])('%s keeps its whole text, last operand included', (line) => {
		const code = one(line).modules[0]?.code ?? '';
		expect(code).toContain('VbaFiles.');
		const reversed = reverseModules([{ fileName: 'M.ts', source: code }]);
		expect(reversed.diagnostics).toEqual([]);
		expect(reversed.modules[0]?.code).toContain(line);
	});
});
