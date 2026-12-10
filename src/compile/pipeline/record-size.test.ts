import { expect, it } from 'vitest';
import { printed } from '../test-support/run-vba';

it('uses Windows VBA storage sizes for nested records and fixed arrays', async () => {
	const source = `Option Explicit
Private Type PaddedRecord
    Tag As Byte
    Measure As Double
    Tail As Byte
End Type
Private Type NestedRecord
    Tag As Byte
    Item As PaddedRecord
    Tail As Byte
End Type
Private Type ArrayRecord
    Tag As Byte
    Values(0 To 2) As Integer
    Tail As Byte
End Type
Public Sub Main()
    Dim p As PaddedRecord, n As NestedRecord, a As ArrayRecord
    Debug.Print CStr(LenB(p)) & "," & LenB(n) & "," & LenB(a)
End Sub`;
	expect(await printed(source)).toEqual(['24,40,10']);
});
