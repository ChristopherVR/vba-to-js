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
