import { expect, it } from 'vitest';
import { translateAndRun } from './test-support/run';

it('copies arrays in Let assignments to Variants without copying Set object references', async () => {
	const source = `Option Explicit
Sub Main()
    Dim source(3 To 4) As Long
    source(3) = 7
    Dim first As Variant, second As Variant
    first = source
    second = first
    first(3) = 9
    second(3) = 11
    Debug.Print source(3), first(3), second(3), LBound(second), UBound(second)

    Dim original As New Collection, aliasRef As Variant
    Set aliasRef = original
    original.Add "one"
    Debug.Print aliasRef.Count
End Sub
`;
	const { result, error, printed } = await translateAndRun(
		[{ name: 'Arrays', kind: 'standard', source }],
		'Arrays',
		'Main',
	);
	expect(result.diagnostics).toEqual([]);
	expect(error).toBeNull();
	expect(printed.map((line) => line.trim().replace(/\s+/g, ' '))).toEqual(['7 9 11 3 4', '1']);
});
