import { expect, it } from 'vitest';
import { check } from './test-support/check-dispatch';
import { translateAndRun } from './test-support/run';

it('keeps the final byte across typed assignments, comparisons and concatenation', async () => {
	const source = `Sub Main()
    Dim a As String, b As String
    a = ChrB$(0)
    b = RightB$("A", 1)
    Debug.Print a = b
    Debug.Print a = ""
    Debug.Print LenB(a)
    Debug.Print AscB(ChrB(255))
    Debug.Print AscW(ChrB$(65) & b)
End Sub`;
	const { printed, error } = await translateAndRun(
		[{ name: 'Test', kind: 'standard', source }],
		'Test',
		'Main',
	);
	expect(error).toBeNull();
	expect(printed.map((s) => s.trim())).toEqual(['True', 'False', '1', '255', '65']);
});

it('aligns whole characters without discarding the destination final byte', async () => {
	// Observed on desktop Excel 16.0.20625. Return byte hex instead of the raw strings.
	const back = await check(
		`Function HexBytes(ByVal value As String) As String
    Dim i As Long
    For i = 1 To LenB(value)
        HexBytes = HexBytes & Right$("0" & Hex$(AscB(MidB(value, i, 1))), 2)
    Next i
End Function
Sub Main()
    Dim s As String, dest As Variant
    For Each dest In Array(ChrB(222), "AB" & ChrB(222), "AB" & ChrB(0))
        s = dest
        LSet s = "Z" & ChrB(255)
        Debug.Print HexBytes(s)
        RSet s = "Z" & ChrB(255)
        Debug.Print HexBytes(s)
        RSet s = "WXYZ"
        Debug.Print HexBytes(s)
    Next dest
End Sub`,
		{},
		[
			'DE',
			'DE',
			'DE',
			'5A002000DE',
			'20005A00DE',
			'57005800DE',
			'5A00200000',
			'20005A0000',
			'5700580000',
		],
	);
	expect(back).toContain('LSet s =');
	expect(back).toContain('RSet s =');
});

it('stores odd StrConv output in an indexable, resizable Byte array', async () => {
	const back = await check(
		`Option Explicit
Option Base 1
Sub Main()
    Dim word As String, payload() As Byte, copy() As Byte
    word = "A" & ChrW(&HFF76) & ChrW(&HFF9E)
    payload = StrConv(word, vbFromUnicode, &H411)
    Debug.Print LBound(payload) & ":" & UBound(payload)
    Debug.Print payload(0) & ":" & payload(1) & ":" & payload(2)
    Debug.Print StrConv(payload, vbUnicode, 1041)
    copy = payload
    ReDim Preserve copy(0 To 3)
    copy(0) = 0
    Debug.Print payload(0) & ":" & copy(0) & ":" & copy(3)
End Sub`,
		{},
		['0:2', '65:182:222', 'Aｶﾞ', '65:0:0'],
	);
	expect(back).toContain('payload = StrConv(');
});

it('packs raw UTF-16 and a trailing byte across a function result, Variant and ByRef', async () => {
	await check(
		`Option Explicit
Private Function Encode(ByVal word As String) As Byte()
    Encode = word
End Function
Private Sub Fill(ByRef bytes() As Byte, ByVal value As Variant)
    bytes = value
End Sub
Sub Main()
    Dim inputText As String, bytes() As Byte, word As String, other As Variant
    inputText = "A" & ChrB(0)
    bytes = Encode(inputText)
    word = bytes
    Debug.Print CStr(inputText = word) & ":" & LenB(word) & ":" & bytes(2)
    other = "B" & ChrB(140)
    Fill bytes, other
    Debug.Print bytes(0) & ":" & bytes(1) & ":" & bytes(2)
    On Error Resume Next
    Fill bytes, 17
    Debug.Print CStr(Err.Number) & ":" & bytes(0)
End Sub`,
		{},
		['True:3:0', '66:0:140', '13:66'],
	);
});

it('keeps fixed Byte arrays intact on rejected ByRef replacement', async () => {
	await check(
		`Option Explicit
Private Sub ReplaceBytes(ByRef a() As Byte)
    a = "Y"
End Sub
Sub Main()
    Dim fixed(0 To 1) As Byte
    fixed(0) = 90
    On Error Resume Next
    ReplaceBytes fixed
    Debug.Print CStr(Err.Number) & ":" & fixed(0)
End Sub`,
		{},
		['13:90'],
	);
});
