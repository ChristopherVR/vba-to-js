// Differences from Excel found by running the same programs in both. The lines are Excel's.
import { expect, it } from 'vitest';
import { translateAndRun } from './test-support/run';

it('checks arithmetic on a length as Integer arithmetic', async () => {
	const source = `Sub Main()
    Dim n As LongLong, r, x
    On Error Resume Next
    x = Len(n) * 10000: Debug.Print x & "," & Err.Number: Err.Clear
    x = Len(n) * 1000: Debug.Print x & "," & Err.Number
End Sub
`;
	const run = await translateAndRun([{ name: 'M', kind: 'standard', source }], 'M', 'Main');
	expect(run.printed).toEqual([',6', '8000,0']);
});

it('reads a property once when an indexed store finds an array in it', async () => {
	const run = await translateAndRun(
		[
			{
				name: 'K',
				kind: 'class',
				source: `Property Get List()
    Debug.Print "read"
    List = Array(4, 5)
End Property
`,
			},
			{
				name: 'M',
				kind: 'standard',
				source: `Sub Main()
    Dim o As Object
    Set o = New K
    On Error Resume Next
    o.List(1) = 5
    Debug.Print Err.Number
End Sub
`,
			},
		],
		'M',
		'Main',
	);
	expect(run.printed).toEqual(['read', ' 451 ']);
});
