import { expect, it } from 'vitest';
import { compileProgram } from '../index';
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

it('counts what the records of an array hold, arrays included', async () => {
	const types =
		'Type Part\nL(3) As Long\nEnd Type\nType Whole\nA As Part\nB(4) As Part\nEnd Type\n';
	const run = async (body: string, maxNestedElements: number) => {
		const program = compileProgram({
			modules: [{ name: 'M', kind: 'standard', source: `${types}Sub Main()\n${body}\nEnd Sub` }],
			limits: { maxNestedElements },
		});
		const { status, error } = await program.run('Main');
		return error?.number ?? status;
	};
	expect(await run('Dim r(9) As Part', 139)).toBe(7);
	expect(await run('Dim r(9) As Part', 140)).toBe('completed');
	expect(await run('Dim r() As Part\nReDim r(9)', 139)).toBe(7);
	expect(await run('Dim r As Whole', 83)).toBe(7);
	expect(await run('Dim r(999999) As Whole', 4_000_000)).toBe(7);
});
