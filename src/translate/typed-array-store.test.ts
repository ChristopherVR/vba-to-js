import { expect, it } from 'vitest';
import { reverseModules } from '../reverse/index';
import { translateAndRun } from './test-support/run';

it('evaluates typed indexed Let values before their subscripts, unlike Variant arrays', async () => {
	const source = `Option Explicit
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
	const { result, printed, error } = await translateAndRun(
		[{ name: 'Order', kind: 'standard', source }],
		'Order',
		'Main',
	);
	const expected = [
		'rhs;typed i;42|rhs;typed i1;typed i2;42|variant i;rhs;42|invalid rhs;13|invalid rhs;13|rhs error;1001',
	];
	expect(error).toBeNull();
	expect(printed).toEqual(expected);

	const restored = reverseModules(
		result.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
	);
	expect(restored.diagnostics).toEqual([]);
	const restoredCode = restored.modules[0]?.code;
	expect(restoredCode).toContain('a(IndexOf("bad subscript", 30)) = Invalid');
	expect(restoredCode).toContain('m(IndexOf("typed i1", 1), IndexOf("typed i2", 2)) = Good');
	expect(restoredCode).toContain('v(IndexOf("variant i", 1)) = Good');
});
