import { expect, it } from 'vitest';
import { translateModules } from '../translate/index';
import { translateAndRun } from '../translate/test-support/run';
import { reverseModules } from './index';

const source = `Option Explicit
Private Sub Change(ByRef values As Variant)
    values(0) = "changed"
    Debug.Print values(0)
End Sub
Public Sub Main()
    Dim values As Variant
    values = Array("original", "other")
    Change (values)
    Debug.Print values(0)
    Change values
    Debug.Print values(0)
End Sub
`;
const modules = [{ name: 'Arrays', kind: 'standard' as const, source }];

it('keeps a Variant ByRef when the only write is to an array element', () => {
	const translated = translateModules(modules);
	expect(translated.diagnostics).toEqual([]);
	const files = translated.modules.map((f) => ({ fileName: f.fileName, source: f.code }));
	const reversed = reverseModules(files);
	expect(reversed.diagnostics).toEqual([]);
	const vba = reversed.modules[0]?.code;
	expect(vba).toContain('Sub Change(ByRef values As Variant)');
	expect(vba).toContain('values(0) = "changed"');
	expect(vba).toContain('Change (values)');
	expect(vba).toContain('Change values');
});

it('copies a forced ByVal array argument but lets direct ByRef update its caller', async () => {
	const { result, error, printed } = await translateAndRun(modules, 'Arrays', 'Main');
	expect(result.diagnostics).toEqual([]);
	expect(error).toBeNull();
	expect(printed.map((line) => line.trim())).toEqual(['changed', 'original', 'changed', 'changed']);
});
