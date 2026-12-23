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

// [MS-VBAL] 5.4.3.3: a ReDim takes a member access expression, whose object may be an element.
it('resizes an array field of an array element', async () => {
	const { out, error } = await run(`Private Type In1
L() As Long
End Type
Private Type P
L() As Long
B(2) As In1
V As Variant
End Type
Sub Main()
Dim a(3) As P, i: i = 1
ReDim a(0).L(2): a(0).L(2) = 7
ReDim Preserve a(0).L(4), a(i).B(i + 1).L(1 To 3): a(1).B(2).L(3) = 8
Debug.Print a(0).L(2); UBound(a(0).L); a(1).B(2).L(3); LBound(a(1).B(2).L)
With a(2)
ReDim .B(0).L(5), .V(6) As Integer
End With
Debug.Print UBound(a(2).B(0).L); TypeName(a(2).V)
On Error Resume Next
ReDim a(9).L(1): Debug.Print Err.Number
End Sub`);
	expect(error).toBeUndefined();
	expect(out).toEqual([' 7  4  8  1 ', ' 5 Integer()', ' 9 ']);
});
