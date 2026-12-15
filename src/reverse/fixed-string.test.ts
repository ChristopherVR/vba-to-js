import { expect, it } from 'vitest';
import { translateModules } from '../translate/index';
import { reverseModules } from './index';

it('round-trips decimal fixed widths from type-only declarations, without comments', () => {
	const translated = translateModules([
		{
			name: 'Widths',
			kind: 'standard',
			source: `Public ModuleText As String * 7
Public Sub Main()
    Dim Text As String * 4
    Static Buffer As String * 12
    Dim Plain As String
    Text = "X"
    Buffer = Text
    Plain = Buffer
End Sub`,
		},
	]);
	const code = translated.modules[0]?.code ?? '';
	expect(code).toContain('type $VbaFixedString_4 = string;');
	expect(code).toContain('fixedString(4)');
	expect(code).toContain("asFixedString('X', 4)");
	expect(translated.diagnostics).toEqual([]);
	const reversed = reverseModules([
		{ fileName: 'Widths.ts', source: code.replace(/^\s*\/\/[^\n]*\n/gm, '') },
	]);
	expect(reversed.diagnostics).toEqual([]);
	expect(reversed.modules[0]?.code).toContain('Public ModuleText As String * 7');
	expect(reversed.modules[0]?.code).toContain('Dim Text As String * 4');
	expect(reversed.modules[0]?.code).toContain('Static Buffer As String * 12');
	expect(reversed.modules[0]?.code).toMatch(/Dim Plain As String\r?\n/);
});

it('does not treat an out-of-range width alias as a fixed VBA string', () => {
	const reversed = reverseModules([
		{
			fileName: 'Widths.ts',
			source: 'type $VbaFixedString_65527 = string;\nexport let x: $VbaFixedString_65527;',
		},
	]);
	expect(reversed.modules[0]?.code).toMatch(/Public x As String\r?\n/);
	expect(reversed.modules[0]?.code).not.toContain('String *');
});

it('preserves only canonical in-range widths on plain string aliases', () => {
	const reversed = reverseModules([
		{
			fileName: 'Widths.ts',
			source: `type $VbaFixedString_65526 = string;
type $VbaFixedString_0004 = string;
type $VbaFixedString_0 = string;
type $VbaFixedString_5 = number;
export let max: $VbaFixedString_65526;
export let padded: $VbaFixedString_0004;
export let zero: $VbaFixedString_0;
export let numeric: $VbaFixedString_5;`,
		},
	]);
	const code = reversed.modules[0]?.code ?? '';
	expect(code).toContain('Public max As String * 65526');
	expect(code).toMatch(/Public padded As String\r?\n/);
	expect(code).toMatch(/Public zero As String\r?\n/);
	expect(code).not.toContain('As String * 5');
});

it('retains a declared constant name for the width rather than baking in its value', () => {
	const translated = translateModules([
		{
			name: 'Widths',
			kind: 'standard',
			source: 'Private Const Width As Long = 4\nPublic Value As String * Width',
		},
	]);
	const source = translated.modules[0]?.code ?? '';
	expect(translated.diagnostics).toEqual([]);
	expect(source).toContain('type $VbaFixedString_Width = string;');
	expect(source).toContain('export let Value: $VbaFixedString_Width = fixedString(Width);');
	const reversed = reverseModules([{ fileName: 'Widths.ts', source }]);
	expect(reversed.diagnostics).toEqual([]);
	expect(reversed.modules[0]?.code).toContain('Private Const Width As Long = 4');
	expect(reversed.modules[0]?.code).toContain('Public Value As String * Width');
});
