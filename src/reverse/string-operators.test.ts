import { expect, it } from 'vitest';
import { translateModules } from '../translate/index';
import { reverseModules } from './index';

it('keeps VBA string addition and concatenation distinct through TypeScript', () => {
	const source = `Option Explicit
Function JoinLabels(leftLabel As String, rightLabel As String) As String
    JoinLabels = (leftLabel + rightLabel) & (" " & "")
End Function
`;
	const translated = translateModules([{ name: 'Labels', kind: 'standard', source }]);
	expect(translated.diagnostics).toEqual([]);
	const file = translated.modules[0];
	if (!file) throw new Error('Expected a translation');
	const reversed = reverseModules([{ fileName: file.fileName, source: file.code }]);
	expect(reversed.diagnostics).toEqual([]);
	expect(reversed.modules[0]?.code).toContain('JoinLabels = leftLabel + rightLabel & (" " & "")');
});

it('still treats handwritten TypeScript string addition as concatenation', () => {
	const reversed = reverseModules([
		{
			fileName: 'labels.ts',
			source: 'export function joinLabels(a: string, b: number): string { return a + b; }',
		},
	]);
	expect(reversed.diagnostics).toEqual([]);
	expect(reversed.modules[0]?.code).toContain('joinLabels = a & b');
});
