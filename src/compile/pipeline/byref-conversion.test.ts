// A ByRef parameter is a variable of its declared type whatever is passed: a late-bound call with a
// variable of another type converts on the way in and back, and a Variant is refused for an object
// parameter when the call is compiled (ByRef argument type mismatch).
import { describe, expect, it } from 'vitest';
import { compileProgram, type CompileOptions } from '../index';
import { DEBUGGED } from '../test-support/run-vba';

const CLASS = `Public Sub Add(ByRef x As Long, ByVal n)
  x = x + n
  Debug.Print TypeName(x) & x
End Sub
Public Sub Fails(ByRef x As Long)
  x = 7: Err.Raise 5
End Sub
Public Sub Text(ByRef s As String)
  s = s & "!"
End Sub
Public Sub Swap(ByRef o As K)
  Debug.Print TypeName(o)
  Set o = Nothing
End Sub`;

async function run(
	body: string,
	more = '',
	options: Partial<CompileOptions> = {},
): Promise<string[]> {
	const out: string[] = [];
	const program = compileProgram({
		...options,
		modules: [
			{
				name: 'M',
				kind: 'standard',
				source: `Type R\n  X As Long\n  V As Variant\nEnd Type\nSub Main()\nDim o As Object: Set o = New K\n${body}\nEnd Sub\n${more}`,
			},
			{ name: 'K', kind: 'class', source: CLASS },
		],
		session: { debug: { print: (line) => void out.push(line.trim()) } },
	});
	const r = await program.run('Main');
	if (r.error) out.push(r.error.description);
	return out;
}

// A late-bound call converts nothing: a variable of another type than the parameter's is error 13.
describe('ByRef arguments of another type', () => {
	it.each([
		['Dim i As Integer: i = 1: o.Add i, 1: Debug.Print TypeName(i) & i', ['Type mismatch']],
		['Dim i As Integer: i = 1: o.Add i, 40000', ['Type mismatch']],
		['Dim l As Long: l = 1: o.Add l, 1: Debug.Print l', ['Long2', '2']],
		['Dim v: v = "3": o.Add v, 1: Debug.Print TypeName(v) & v', ['Type mismatch']],
		['Dim a(1) As Integer: a(1) = 1: o.Add a(1), 1: Debug.Print a(1)', ['Type mismatch']],
		['Dim s: s = 5: o.Text s: Debug.Print TypeName(s) & s', ['Type mismatch']],
		['Dim s: s = "x": o.Add s, 1', ['Type mismatch']],
		['Dim i As Integer: i = 1: On Error Resume Next: o.Fails i: Debug.Print i', ['1']],
		['Dim v: Set v = New K: o.Swap v: Debug.Print v Is Nothing', ['Type mismatch']],
		['Dim v: v = 5: o.Swap v', ['Type mismatch']],
	])('%s', async (body, expected) => {
		expect(await run(body)).toEqual(expected);
		expect(await run(body, '', DEBUGGED)).toEqual(expected);
	});

	it('refuses an element of an array in a Variant for a typed parameter', async () => {
		const sub = 'Sub S(x As Long)\nx = x + 1: Debug.Print TypeName(x)\nEnd Sub';
		const refused = [expect.stringContaining('ByRef argument type mismatch')];
		expect(await run('Dim v: v = Array(1): S v(0): Debug.Print v(0)', sub)).toEqual(refused);
		expect(await run('Dim v: v = Array(1): S (v(0)): Debug.Print v(0)', sub)).toEqual([
			'Long',
			'1',
		]);
	});

	it.each(['K', 'Object'])('refuses a Variant for a parameter As %s', async (type) => {
		const sub = `Sub S(x As ${type})\nEnd Sub`;
		const refused = [expect.stringContaining('ByRef argument type mismatch')];
		expect(await run('Dim v: Set v = o: S v', sub)).toEqual(refused);
		expect(await run('Dim n As Long: S n', sub)).toEqual(refused);
		expect(await run('S o', sub)).toEqual([]);
		// Parentheses pass the value of an object, which this one does not have.
		const none = [expect.stringContaining("doesn't support this property or method")];
		expect(await run('S (o)', sub)).toEqual(none);
		expect(await run('Dim v: Set v = o: S (v)', sub)).toEqual(none);
		expect(await run('Dim v: v = Array(5): S v(0)', sub)).toEqual(refused);
	});
});

describe('whole numbers and storage', () => {
	it('has no negative zero among whole numbers', async () => {
		const body = `Dim i As Integer, b As Byte, l As Long, d As Double: i = -5: d = l * i
Debug.Print d & i * 0 & b * i & (i * 0) \\ 1 & CInt(-0.4) & CLng(-0.4) & -l: Debug.Print -0#`;
		expect(await run(body)).toEqual(['0000000', '-0']);
	});

	it('keeps the storage of an element a record is assigned to', async () => {
		const body = `Dim a(1) As R, n As R, z: z = VarPtr(a(1).X): n.X = 3: a(1) = n: n.X = 4
Debug.Print VarPtr(a(1).X) = z, a(1).X: a(0) = a(1): a(1).X = 9: Debug.Print a(0).X`;
		expect(await run(body)).toEqual([expect.stringMatching(/^True +3$/), '3']);
	});
});
