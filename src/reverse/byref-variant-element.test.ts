import { expect, it } from 'vitest';
import { translateAndRun } from '../translate/test-support/run';
import { reverseModules } from './index';

const source = `Option Explicit
Private Sub Bump(ByRef value As Variant)
    value = value + 10
End Sub
Private Sub Ignore(ByRef value As Variant)
End Sub
Public Sub Main()
    Dim typed(1 To 2, -1 To 0) As Long, values As Variant, called As Variant
    typed(2, -1) = 5
    values = typed
    Bump values(2, -1)
    Debug.Print values(2, -1), typed(2, -1)
    Bump (values(2, -1))
    Debug.Print values(2, -1)
    Set called = New Collection
    called.Add 7
    Bump called(1)
    Debug.Print called.Item(1)
    On Error Resume Next
    Bump values(2)
    Debug.Print Err.Number
    Err.Clear
    Ignore values(2)
    Debug.Print Err.Number
End Sub
`;
const modules = [{ name: 'Elements', kind: 'standard' as const, source }];

it('writes a late-bound VBA array element through a reference and reverses that call', async () => {
	const { result, error, printed } = await translateAndRun(modules, 'Elements', 'Main');
	expect(result.diagnostics).toEqual([]);
	expect(error).toBeNull();
	expect(printed.map((line) => line.trim().replace(/\s+/g, ' '))).toEqual([
		'15 5',
		'15',
		'7',
		'9',
		'9',
	]);
	const files = result.modules.map((f) => ({ fileName: f.fileName, source: f.code }));
	const reversed = reverseModules(files);
	expect(reversed.diagnostics).toEqual([]);
	const vba = reversed.modules[0]?.code;
	expect(vba).toContain('Bump values(2, -1)');
	expect(vba).toContain('Bump (values(2, -1))');
});
