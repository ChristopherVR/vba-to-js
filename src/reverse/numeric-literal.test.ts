import { expect, it } from 'vitest';
import { translateModules } from '../translate/index';
import { reverseModules } from './index';

it('round-trips signed radix values, explicit numeric types and constant declarations', () => {
	const source = `Option Explicit
Public Const Bits As Integer = &H8000
Public Sub ShowValues()
    Debug.Print VarType(&O177777), VarType(&HFFFF&), VarType(1#), VarType(1E+3), VarType(1D+3)
End Sub
`;
	const translated = translateModules([{ name: 'Numbers', kind: 'standard', source }]);
	expect(translated.diagnostics).toEqual([]);
	const file = translated.modules[0];
	if (!file) throw new Error('Expected a translation');
	expect(file.code).toContain("numericLiteral(-32768, '&H8000')");
	const reversed = reverseModules([{ fileName: file.fileName, source: file.code }]);
	expect(reversed.diagnostics).toEqual([]);
	expect(reversed.modules[0]?.code).toContain('Public Const Bits As Integer = &H8000');
	expect(reversed.modules[0]?.code).toContain(
		'Debug.Print VarType(&O177777), VarType(&HFFFF&), VarType(1#), VarType(1E+3), VarType(1D+3)',
	);
});

it('honours an edit to the TypeScript number instead of restoring stale spelling', () => {
	const reversed = reverseModules([
		{
			fileName: 'Numbers.ts',
			source: `import { numericLiteral } from 'vba-to-js/helpers';
export function example(): number { return numericLiteral(9, '1#'); }`,
		},
	]);
	expect(reversed.diagnostics).toEqual([]);
	expect(reversed.modules[0]?.code).toContain('example = 9');
});

it('rejects spelling that is not one numeric literal', () => {
	const reversed = reverseModules([
		{
			fileName: 'Numbers.ts',
			source: `import { numericLiteral } from 'vba-to-js/helpers';
export function example(): number { return numericLiteral(3, '1 + 2'); }`,
		},
	]);
	expect(reversed.diagnostics.map((d) => d.message)).toContain(
		'numericLiteral spelling must be a single valid VBA number',
	);
});
