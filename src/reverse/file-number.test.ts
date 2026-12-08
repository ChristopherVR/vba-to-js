import { expect, it } from 'vitest';
import { translateModules } from '../translate/index';
import { reverseModules } from './index';

it('preserves an explicit file-number prefix without adding it to other arguments', () => {
	const source = `Option Explicit
Function ReadChunk(handle As Integer) As String
    ReadChunk = Input(2, #handle) & Input(2, handle)
End Function
`;
	const translated = translateModules([{ name: 'Reader', kind: 'standard', source }]);
	expect(translated.diagnostics).toEqual([]);
	const file = translated.modules[0];
	if (!file) throw new Error('Expected a translation');
	expect(file.code).toMatch(/Input\(2, fileNumber\(handle(?:\.value)?\)\)/);
	const reversed = reverseModules([{ fileName: file.fileName, source: file.code }]);
	expect(reversed.diagnostics).toEqual([]);
	expect(reversed.modules[0]?.code).toContain('Input(2, #handle) & Input(2, handle)');
});
