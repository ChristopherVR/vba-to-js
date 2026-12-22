import { expect, it } from 'vitest';
import { compileProgram } from './compile';

it('coerces declared scalar array Let values before evaluating subscripts', async () => {
	const source = `
Option Explicit
Private seq As String
Private Function IndexOf(ByVal tag As String, ByVal n As Long) As Long
    seq = seq & tag & ";"
    IndexOf = n
End Function
Private Function Good() As Long
    seq = seq & "rhs;"
    Good = 42
End Function
Private Function Invalid() As String
    seq = seq & "invalid rhs;"
    Invalid = "abc"
End Function
Private Function Boom() As Long
    seq = seq & "rhs error;"
    Err.Raise 1001
End Function
Public Function Observe() As String
    Dim a(0 To 2) As Long, m(0 To 2, 0 To 2) As Long, v As Variant
    v = Array(0, 0, 0)
    a(IndexOf("typed i", 1)) = Good()
    seq = seq & CStr(a(1)) & "|"
    m(IndexOf("typed i1", 1), IndexOf("typed i2", 2)) = Good()
    seq = seq & CStr(m(1, 2)) & "|"
    v(IndexOf("variant i", 1)) = Good()
    seq = seq & CStr(v(1)) & "|"
    On Error Resume Next
    a(IndexOf("bad subscript", 30)) = Invalid()
    seq = seq & CStr(Err.Number) & "|"
    Err.Clear
    a(IndexOf("good subscript", 1)) = Invalid()
    seq = seq & CStr(Err.Number) & "|"
    Err.Clear
    a(IndexOf("unreached subscript", 1)) = Boom()
    Observe = seq & CStr(Err.Number)
End Function
Public Sub Main()
    Debug.Print Observe()
End Sub
`;
	const program = compileProgram({
		modules: [{ name: 'OrderProbe', kind: 'standard', source }],
	});
	const run = await program.run('Observe');
	expect(run).toMatchObject({
		ok: true,
		value: {
			vt: 8,
			v: 'rhs;typed i;42|rhs;typed i1;typed i2;42|variant i;rhs;42|invalid rhs;13|invalid rhs;13|rhs error;1001',
		},
	});
});
