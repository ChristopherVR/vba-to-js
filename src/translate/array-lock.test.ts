import { expect, it } from 'vitest';
import { translateAndRun } from './test-support/run';

it('releases borrowed array elements on errors in the callee and in later arguments', async () => {
	const source = `Dim a() As Long
Sub WriteBoth(ByRef x As Long, ByRef y As Long)
    x = 4
    y = 5
    ReDim Preserve a(8)
End Sub
Sub Main()
    On Error Resume Next
    ReDim a(2)
    WriteBoth a(1), a(2)
    Debug.Print Err.Number
    Err.Clear
    ReDim Preserve a(4)
    Debug.Print UBound(a)
    Debug.Print a(2)
    WriteBoth a(1), a(99)
    Debug.Print Err.Number
    ReDim a(6)
    Debug.Print UBound(a)
End Sub`;
	const { printed, error } = await translateAndRun(
		[{ name: 'Test', kind: 'standard', source }],
		'Test',
		'Main',
	);
	expect(error).toBeNull();
	expect(printed.map((s) => s.trim())).toEqual(['10', '4', '5', '9', '6']);
});
