// A With block whose subject could not be evaluated has none: error 91 for each of its members,
// whether or not the block was entered before.
import { describe, expect, it } from 'vitest';
import { compileProgram, type CompileOptions } from '../index';
import { DEBUGGED } from '../test-support/run-vba';

async function output(body: string, options: Partial<CompileOptions> = {}): Promise<string> {
	const out: string[] = [];
	const program = compileProgram({
		...options,
		modules: [
			{
				name: 'M',
				kind: 'standard',
				source: `Type R
  V As Long
  O As C
End Type
Function Rec(ok) As R
  If Not ok Then Err.Raise 6
  Rec.V = 7
End Function
Function Obj(ok) As C
  If Not ok Then Err.Raise 6
  Set Obj = New C
End Function
Sub Main()
  Dim r() As R, c As New C, i, x As R
  On Error Resume Next
  ${body}
End Sub`,
			},
			{ name: 'C', kind: 'class', source: 'Public O As C, V' },
		],
		session: { debug: { print: (line) => void out.push(line.trim()) } },
	});
	const r = await program.run('Main');
	if (r.status !== 'completed') out.push(`${r.status} ${r.error?.description}`);
	return out.join(', ');
}

const CASES: [body: string, expected: string][] = [
	[
		'ReDim r(1): Erase r: With r(1): Err.Clear: .V = 1: Debug.Print Err.Number: Err.Clear: Debug.Print .V: Debug.Print Err.Number: End With',
		'91, 91',
	],
	['With Rec(False): Err.Clear: Debug.Print .V: Debug.Print Err.Number: End With', '91'],
	[
		'For i = 1 To 2: Err.Clear: With c.O.O: Debug.Print Err.Number: .V = 1: Debug.Print Err.Number: End With: Next',
		'91, 91, 91, 91',
	],
	[
		'For i = 1 To 3: With Rec(i <> 2): Err.Clear: .V = 1: Debug.Print Err.Number: End With: Next',
		'0, 91, 0',
	],
	[
		'For i = 1 To 3: With Obj(i <> 2): Err.Clear: .V = 1: Debug.Print Err.Number: End With: Next',
		'0, 91, 0',
	],
	[
		'i = 0\nAgain: With Obj(i = 0)\nErr.Clear: .V = 1: Debug.Print Err.Number: i = i + 1\nIf i = 1 Then GoTo Again\nEnd With',
		'0, 91',
	],
	[
		// Microsoft's page on error 91 names a GoTo into a With block as one of its causes.
		'With x\n.V = 1\nInside: Debug.Print .V\nDebug.Print Err.Number\nEnd With\ni = i + 1: If i = 1 Then GoTo Inside',
		'1, 0, 91',
	],
];

describe('a With block without its subject', () => {
	it.each(CASES)('%s', async (body, expected) => {
		expect(await output(body)).toBe(expected);
		expect(await output(body, DEBUGGED)).toBe(expected);
	});
});
