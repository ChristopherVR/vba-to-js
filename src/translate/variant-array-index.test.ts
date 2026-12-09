import { expect, it } from 'vitest';
import { translateAndRun } from './test-support/run';

it('checks the full rank of each access to a late-bound VBA array', async () => {
	const source = `Option Explicit
Sub Main()
    Dim matrix(1 To 2, -1 To 1) As Long
    Dim data As Variant, nested As Variant
    matrix(2, -1) = 23
    data = matrix
    nested = Array(Array(37))
    Debug.Print data(2, -1), nested(0)(0), data(2.1, "-1")
    On Error Resume Next
    Debug.Print data(1)
    Debug.Print "too few", Err.Number
    Err.Clear
    Debug.Print nested(0, 0)
    Debug.Print "too many", Err.Number
    Err.Clear
    Debug.Print data(3, -1)
    Debug.Print "out of bounds", Err.Number
End Sub
`;
	const { result, error, printed } = await translateAndRun(
		[{ name: 'Arrays', kind: 'standard', source }],
		'Arrays',
		'Main',
	);
	expect(result.diagnostics).toEqual([]);
	expect(error).toBeNull();
	expect(printed.map((line) => line.trim().replace(/\s+/g, ' '))).toEqual([
		'23 37 23',
		'too few 9',
		'too many 9',
		'out of bounds 9',
	]);
});
