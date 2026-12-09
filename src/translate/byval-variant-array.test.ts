import { expect, it } from 'vitest';
import { translateAndRun } from './test-support/run';

it('passes a copy of a VBA array to ByVal Variant parameters, but preserves object identity', async () => {
	const source = `Option Explicit
Private Sub Change(ByVal values As Variant)
    values(LBound(values)) = "changed"
    Debug.Print values(LBound(values))
End Sub

Private Sub ByRefChange(ByRef values As Variant)
    values(0) = "byref"
End Sub

Private Sub AddOne(ByVal bag As Variant)
    bag.Add "new"
End Sub

Public Sub Main()
    Dim first As Variant, second(1 To 2) As String, bag As Collection
    first = Array("original", "other")
    second(1) = "original typed"
    Change first
    Debug.Print first(0)
    Change second
    Debug.Print second(1)
    ByRefChange first
    Debug.Print first(0)
    Set bag = New Collection
    AddOne bag
    Debug.Print bag.Count
End Sub
`;
	const { result, error, printed } = await translateAndRun(
		[{ name: 'Parameters', kind: 'standard', source }],
		'Parameters',
		'Main',
	);
	expect(result.diagnostics).toEqual([]);
	expect(error).toBeNull();
	expect(printed.map((line) => line.trim())).toEqual([
		'changed',
		'original',
		'changed',
		'original typed',
		'byref',
		'1',
	]);
});
