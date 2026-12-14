import { describe, expect, it } from 'vitest';
import { chrB, vInt } from 'vba-interpreter/runtime';
import { printed, runVba } from '../test-support/run-vba';

describe('String storage', () => {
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
