// ReDim of a Variant: "type describes the type of each element of the array" (VBA reference).
import { expect, it } from 'vitest';
import { compileProgram } from './compile';

async function run(source: string) {
	const out: string[] = [];
	const r = await compileProgram({
		modules: [{ name: 'M', kind: 'standard', source }],
		session: { debug: { print: (line: string) => void out.push(line) } },
	}).run('Main');
	return { out, error: r.error?.number };
}

it('gives the elements of an array in a Variant the type of the As clause', async () => {
	const { out, error } = await run(`Private Type P
X As Long
End Type
Sub Main()
Dim v As Variant
ReDim v(2) As Long: Debug.Print TypeName(v); v(0)
ReDim v(1 To 3) As String * 2: Debug.Print TypeName(v); Len(v(1))
ReDim v(2) As Object: Debug.Print v(1) Is Nothing
ReDim v(2): v(0) = "a": Debug.Print TypeName(v(0))
End Sub`);
	expect(error).toBe(91);
	expect(out).toEqual(['Long() 0 ', 'String() 2 ', 'True']);
});

it('keeps the element type without an As clause', async () => {
	const { out, error } = await run(`Sub Main()
Dim v As Variant, a(3) As Integer
v = a
ReDim v(1): Debug.Print TypeName(v)
ReDim Preserve v(4): Debug.Print TypeName(v); UBound(v)
v = 5: ReDim v(1): Debug.Print TypeName(v)
End Sub`);
	expect(error).toBeUndefined();
	expect(out).toEqual(['Integer()', 'Integer() 4 ', 'Variant()']);
});
