// A late-bound call passes the same arguments by reference as the early-bound one: variables,
// elements and record fields; anything else is a copy.
import { describe, expect, it } from 'vitest';
import { compileProgram, type CompileOptions } from '../index';
import { DEBUGGED } from '../test-support/run-vba';

const CLASS = `Sub L(x)
  x = x + 5
End Sub
Sub Typed(x As Long)
  x = x + 5
End Sub
Sub Many(ParamArray p())
  p(0) = p(0) + 5
End Sub
Sub Fill(x() As Long)
  x(0) = 9
  ReDim Preserve x(3)
End Sub
Property Let P(x, y)
  x = x + y
End Property`;

async function output(
	type: string,
	statement: string,
	show: string,
	options: Partial<CompileOptions> = {},
): Promise<string> {
	const out: string[] = [];
	const program = compileProgram({
		...options,
		modules: [
			{
				name: 'M',
				kind: 'standard',
				source: `Type In1
  N As Long
End Type
Type R
  N As Long
  A() As Long
  S As In1
End Type
Public Common As R
Function Make() As R
  Make.N = 1
End Function
Sub Main()
  Dim o As ${type}, r As R, a(2) As R, v, x As Long: Set o = New C
  ReDim r.A(1): ReDim v(1): v(1) = 1
  ${statement}
  Debug.Print ${show}
End Sub`,
			},
			{ name: 'C', kind: 'class', source: CLASS },
		],
		session: { debug: { print: (line) => void out.push(line.trim()) } },
	});
	const r = await program.run('Main');
	if (r.status !== 'completed') out.push(`${r.status} ${r.error?.description}`);
	return out.join(', ');
}

const CASES: [statement: string, show: string, expected: string][] = [
	['o.L r.N', 'r.N', '5'],
	['o.L (r.N)', 'r.N', '0'],
	['o.Typed r.N', 'r.N', '5'],
	['o.L r.S.N', 'r.S.N', '5'],
	['o.L a(1).S.N', 'a(1).S.N', '5'],
	['o.L M.Common.N: o.L Common.N', 'Common.N', '10'],
	['With r.S: o.L .N: End With', 'r.S.N', '5'],
	['o.L Make().N', 'Make().N', '1'],
	['o.L v(1)', 'v(1)', '6'],
	['o.Many r.N', 'r.N', '5'],
	['o.P(r.N) = 3', 'r.N', '3'],
	['o.Fill r.A', 'r.A(0); UBound(r.A)', '9  3'],
	['o.L undeclared: o.L undeclared', 'undeclared', '10'],
];

describe('arguments passed by reference', () => {
	it.each(CASES)('%s', async (statement, show, expected) => {
		expect(await output('C', statement, show)).toBe(expected);
		expect(await output('Object', statement, show)).toBe(expected);
		expect(await output('C', statement, show, DEBUGGED)).toBe(expected);
		expect(await output('Object', statement, show, DEBUGGED)).toBe(expected);
	});
});
