import { expect, it } from 'vitest';
import { translateAndRun } from './test-support/run';

it('indexes a Collection returned by a property and reports errors on scalar Let', async () => {
	const source = `Dim entries As New Collection
Property Get Items() As Collection
    Set Items = entries
End Property
Sub Main()
    entries.Add "original", "key"
    On Error Resume Next
    entries(1) = "changed"
    Debug.Print Err.Number
    Debug.Print Items("key")
    Err.Clear
    entries("missing") = "changed"
    Debug.Print Err.Number
End Sub`;
	const { printed, error } = await translateAndRun(
		[{ name: 'Test', kind: 'standard', source }],
		'Test',
		'Main',
	);
	expect(error).toBeNull();
	expect(printed.map((s) => s.trim())).toEqual(['424', 'original', '424']);
});
