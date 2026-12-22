import { describe, expect, it } from 'vitest';
import { vLng } from 'vba-interpreter/runtime';
import { compileProgram } from './compile';

async function lines(source: string): Promise<string[]> {
	const out: string[] = [];
	const program = compileProgram({
		modules: [{ name: 'M', kind: 'standard', source }],
		session: { debug: { print: (text) => out.push(text.trim()) } },
	});
	const result = await program.run('Main');
	return [...out, ...(result.ok ? [] : [`error ${result.status} ${result.error?.number}`])];
}

describe('ParamArray elements stand for the caller variables', () => {
	it('writes through to variables, elements and arrays, not to expressions', async () => {
		expect(
			await lines(`Sub Main()
 Dim a As Long, b As String, c, arr(2) As Integer
 F a, b, c, arr(1), arr, a + 1
 Debug.Print a & b & c & arr(1) & arr(2)
End Sub
Sub F(ParamArray p())
 p(0) = 5: p(1) = "x": p(2) = 7: p(3) = 9: p(4)(2) = 3: p(5) = 100
 Debug.Print TypeName(p(0)) & TypeName(p(4))
End Sub`),
		).toEqual(['LongInteger()', '5x793']);
	});

	it('reads the present value and passes elements on by reference', async () => {
		expect(
			await lines(`Dim g As Long
Sub Main()
 Dim x: x = 1
 F x, x, g
 Debug.Print x
End Sub
Sub F(ParamArray p())
 p(0) = 6: g = 8
 Debug.Print p(1) & p(2)
 Dim e: For Each e In p: Debug.Print e: Next
 Bump p(0)
End Sub
Sub Bump(n): n = n + 1: End Sub`),
		).toEqual(['68', '6', '6', '8', '7']);
	});

	it('is cut loose by a copy', async () => {
		expect(
			await lines(`Sub Main()
 Dim a As Long, v: a = 1
 v = Copy(a): v(0) = 50
 Resize a: Debug.Print a & v(0)
End Sub
Function Copy(ParamArray p()): Copy = p: End Function
Sub Resize(ParamArray p()): Dim q: q = p: ReDim Preserve q(2): q(0) = 9: Erase q: End Sub`),
		).toEqual(['150']);
	});

	it.each(['ReDim Preserve p(2)', 'Erase p', 'Other p'])('does not compile %s', async (body) => {
		const source = `Sub Main()\n F 1\nEnd Sub
Sub F(ParamArray p())\n ${body}\nEnd Sub
Sub Other(q())\nEnd Sub`;
		expect(await lines(source)).toEqual(['error compile 0']);
	});

	it('coerces a store to the variable type', async () => {
		expect(
			await lines(`Sub Main()
 Dim a As Long: F a
End Sub
Sub F(ParamArray p()): p(0) = "abc": End Sub`),
		).toEqual(['error runtime 13']);
	});

	it('cannot resize an array while an element of it is borrowed', async () => {
		expect(
			await lines(`Dim d() As Long
Sub Main()
 ReDim d(3): F d(1)
End Sub
Sub F(ParamArray p()): ReDim d(9): End Sub`),
		).toEqual(['error runtime 10']);
	});

	it('takes the arguments a host passes', async () => {
		const program = compileProgram({
			modules: [
				{
					name: 'M',
					kind: 'standard',
					source:
						'Function Total(first, ParamArray p())\nDim e\nTotal = first\nFor Each e In p: Total = Total + e: Next\nEnd Function',
				},
			],
		});
		expect(await program.run('Total', [vLng(1), vLng(2), vLng(3)])).toMatchObject({
			value: { v: 6 },
		});
	});
});
