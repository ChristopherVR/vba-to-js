import { expect, it } from 'vitest';
import { translateAndRun } from '../translate/test-support/run';
import { reverseModules } from './index';

const source = `Option Explicit
Public Sub Main()
    Dim words() As String, boxed As Variant, item As Variant, turns As Long
    item = "untouched"
    On Error Resume Next
    For Each item In words
        turns = turns + 1
        Debug.Print Err.Number, item
    Next
    Debug.Print Err.Number, turns
    Err.Clear
    boxed = words
    For Each item In boxed
        turns = turns + 1
    Next
    Debug.Print Err.Number, turns, item
    Err.Clear
    boxed = VBA.Array()
    For Each item In boxed
        Debug.Print "unexpected empty body"
    Next
    Debug.Print Err.Number, item
    ReDim words(3 To 4)
    words(3) = "first"
    words(4) = "second"
    For Each item In words
        Debug.Print item
    Next
    Debug.Print Err.Number
End Sub
Public Sub WithoutHandler()
    Dim words() As String, item As Variant
    For Each item In words
        Debug.Print "unexpected body"
    Next
    Debug.Print "unexpected continuation"
End Sub
`;
const modules = [{ name: 'Enumeration', kind: 'standard' as const, source }];

it('resumes once without replacing the item when a managed array is not allocated', async () => {
	const { result, error, printed } = await translateAndRun(modules, 'Enumeration', 'Main');
	expect(result.diagnostics).toEqual([]);
	expect(error).toBeNull();
	expect(printed.map((line) => line.trim().replace(/\s+/g, ' '))).toEqual([
		'92 untouched',
		'92 1',
		'92 2 untouched',
		'0 untouched',
		'first',
		'second',
		'0',
	]);
	const files = result.modules.map((f) => ({ fileName: f.fileName, source: f.code }));
	const reversed = reverseModules(files);
	expect(reversed.diagnostics).toEqual([]);
	const vba = reversed.modules[0]?.code;
	expect(vba).toContain('On Error Resume Next');
	expect(vba).toContain('For Each item In words');
	expect(vba).toContain('For Each item In boxed');
});

it('raises error 92 when the unallocated array loop has no handler', async () => {
	const { result, error, printed } = await translateAndRun(
		modules,
		'Enumeration',
		'WithoutHandler',
	);
	expect(result.diagnostics).toEqual([]);
	expect(error).toMatchObject({ number: 92 });
	expect(printed).toEqual([]);
});
