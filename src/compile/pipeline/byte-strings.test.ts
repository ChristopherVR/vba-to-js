import { describe, expect, it } from 'vitest';
import { chrB, vInt } from 'vba-interpreter/runtime';
import { printed, runVba } from '../test-support/run-vba';

describe('String storage', () => {
	it('preserves the destination trailing byte through LSet and RSet', async () => {
		// Desktop Excel 16.0.20625. Print hex to avoid relying on odd-length string display.
		const source = `Function HexBytes(ByVal value As String) As String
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
End Sub`;
		expect(await printed(source)).toEqual([
			'DE',
			'DE',
			'DE',
			'5A002000DE',
			'20005A00DE',
			'57005800DE',
			'5A00200000',
			'20005A0000',
			'5700580000',
		]);
	});

	it('preserves every byte of a runtime string on entry, local assignment and return', async () => {
		const source = `Function Echo(ByVal incoming As String) As String
    Dim local As String
    local = incoming
    Echo = local
End Function`;
		const input = chrB(vInt(65));
		const { result } = await runVba(source, 'Echo', { args: [input] });
		expect(result.ok).toBe(true);
		expect(result.value).toEqual(input);
	});

	it('keeps the runtime byte lengths through ByRef and ByVal calls', async () => {
		const source = `Sub Fill(ByRef target As String)
    target = ChrB$(65)
End Sub
Function AppendByte(ByVal value As String) As String
    AppendByte = value & ChrB$(66)
End Function
Sub Main()
    Dim s As String
    Fill s
    Debug.Print LenB(s) = LenB(ChrB$(65))
    Debug.Print LenB(AppendByte(s)) = LenB(ChrB$(65) & ChrB$(66))
End Sub`;
		expect(await printed(source)).toEqual(['True', 'True']);
	});
});
