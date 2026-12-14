import { expect, it } from 'vitest';
import { translateAndRun } from './test-support/run';

it('keeps the final byte across typed assignments, comparisons and concatenation', async () => {
	const source = `Sub Main()
    Dim a As String, b As String
    a = ChrB$(0)
    b = RightB$("A", 1)
    Debug.Print a = b
    Debug.Print a = ""
    Debug.Print LenB(a)
    Debug.Print AscB(ChrB(255))
    Debug.Print AscW(ChrB$(65) & b)
End Sub`;
	const { printed, error } = await translateAndRun(
		[{ name: 'Test', kind: 'standard', source }],
		'Test',
		'Main',
	);
	expect(error).toBeNull();
	expect(printed.map((s) => s.trim())).toEqual(['True', 'False', '1', '255', '65']);
});
