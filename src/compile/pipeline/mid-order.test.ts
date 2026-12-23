// The order in which `Mid(a(i), start, length) = value` and `MidB` evaluate their parts, as observed
// in desktop Excel (`src/translate/indexed-mid.test.ts` has the same programs translated): the
// subscripts, whose element has to exist, then start, length and the value; the element is read last.
import { describe, expect, it } from 'vitest';
import { DEBUGGED, printed } from '../test-support/run-vba';

const PARTS = `Option Explicit
Private seq As String
Private a(1 To 2) As String
Private d() As String
Private Function Part(ByVal tag As String, ByVal number As Long) As Long
    seq = seq & tag
    Part = number
End Function
Private Function Replacement() As String
    seq = seq & "v"
    Replacement = "Z"
End Function
Private Function Changing() As String
    seq = seq & "v"
    a(1) = "XYZ"
    Changing = "Q"
End Function
Private Function Resizing() As String
    ReDim Preserve d(5)
    d(1) = "WXYZ"
    Resizing = "Q"
End Function
Private Function Clearing() As String
    Erase d
    Clearing = "Q"
End Function
`;

async function run(body: string): Promise<string[]> {
	const source = `${PARTS}Public Sub Main()\n${body}\nEnd Sub`;
	const out = await printed(source);
	expect(await printed(source, DEBUGGED)).toEqual(out);
	return out;
}

describe('the order Excel evaluates Mid and MidB of an array element in', () => {
	it('runs the subscripts, start, length and the value', async () => {
		const body = `Dim m(1 To 2, 1 To 2) As String
a(1) = "abc": a(2) = "def": m(1, 2) = "ghi"
Mid(a(Part("i", 1)), Part("s", 2), Part("l", 1)) = Replacement()
Debug.Print seq & "|" & a(1) & "|" & a(2)
seq = ""
MidB(m(Part("i", 1), Part("j", 2)), Part("s", 3)) = Replacement()
Debug.Print seq & "|" & m(1, 2)`;
		expect(await run(body)).toEqual(['islv|aZc|def', 'ijsv|gZi']);
	});

	it('checks the element before the operands and reads it after them', async () => {
		const body = `a(1) = "abc"
Mid(a(1), Part("s", 2)) = Changing()
Debug.Print seq & "|" & a(1)
seq = ""
On Error Resume Next
Mid(a(3), Part("s", 2)) = Changing()
Debug.Print seq & ":" & Err.Number`;
		expect(await run(body)).toEqual(['sv|XQZ', ':9']);
	});

	it('does the same where the procedure resumes at a label', async () => {
		const body = `On Error GoTo failed
a(1) = "abc"
Mid(a(Part("i", 1)), Part("s", 2)) = Replacement()
Debug.Print seq & "|" & a(1)
seq = ""
Mid(a(Part("i", 3)), Part("s", 2)) = Replacement()
Debug.Print "after " & seq
Exit Sub
failed:
Debug.Print Err.Number
Resume Next`;
		expect(await run(body)).toEqual(['isv|aZc', ' 9 ', 'after i']);
	});
});

// Not compared with Excel: compiled and translated code agree on these.
describe('an element whose array changes while Mid evaluates its operands', () => {
	it('can be resized or erased', async () => {
		const body = `ReDim d(3): d(1) = "abcd"
Mid(d(1), Part("s", 2)) = Resizing()
Debug.Print d(1); UBound(d)
On Error Resume Next
Mid(d(1), 2) = Clearing()
Debug.Print Err.Number: Err.Clear
ReDim d(1): Debug.Print Err.Number`;
		expect(await run(body)).toEqual(['WQYZ 5 ', ' 9 ', ' 0 ']);
	});

	it('is found first in a Variant and in a field of a record too, with one or in one', async () => {
		const source = `Type R
S(3) As String
End Type
Type P
Name As String
End Type
Function Say(t, x)
Debug.Print t;: Say = x
End Function
Sub Main()
Dim v, u As R, rows(2) As R, n(2) As P
v = Array("abc"): u.S(1) = "abc"
Mid(v(Say("i", 0)), Say("s", 2)) = Say("v", "Z"): Debug.Print "|"; v(0)
Mid(u.S(Say("i", 1)), Say("s", 2)) = Say("v", "Z"): Debug.Print "|"; u.S(1)
rows(2).S(1) = "abc": n(2).Name = "abc"
Mid(rows(Say("i", 2)).S(Say("j", 1)), Say("s", 2)) = Say("v", "Z"): Debug.Print "|"; rows(2).S(1)
Mid(n(Say("i", 2)).Name, Say("s", 2)) = Say("v", "Z"): Debug.Print "|"; n(2).Name
On Error Resume Next
Mid(n(Say("i", 3)).Name, Say("s", 2)) = Say("v", "Z"): Debug.Print Err.Number
End Sub`;
		expect(await printed(source)).toEqual(['isv|aZc', 'isv|aZc', 'ijsv|aZc', 'isv|aZc', 'i 9 ']);
	});
});
