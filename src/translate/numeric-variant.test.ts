import { describe, expect, it } from 'vitest';
import { translateAndRun } from './test-support/run';

async function run(source: string, entry = 'Main', host: Record<string, unknown> = {}) {
	const result = await translateAndRun([{ name: 'M', kind: 'standard', source }], 'M', entry, host);
	expect(result.result.diagnostics).toEqual([]);
	expect(result.error).toBeNull();
	return result;
}

describe('numeric Variant subtypes', () => {
	it('retains subtypes through conversions, containers and procedure arguments', async () => {
		const { printed } = await run(`Option Explicit
Private Sub Inspect(ParamArray items() As Variant)
    Dim item As Variant
    For Each item In items
        Debug.Print TypeName(item)
    Next item
End Sub
Sub Main()
    Dim n As Double, a As Variant, d As Object
    n = 2
    a = Array(CByte(1), 1, 1&, CSng(1), n)
    Set d = CreateObject("Scripting.Dictionary")
    d.Add "c", CCur(2.25)
    Inspect a(0), a(1), a(2), a(3), a(4), d("c"), CDec("2.5")
    Debug.Print TypeName(Abs("-2"))
    Debug.Print TypeName(IIf(True, CInt(17), 7&))
    Debug.Print CStr(VarType(CVar(CInt(42))))
End Sub
`);
		expect(printed).toEqual([
			'Byte',
			'Integer',
			'Long',
			'Single',
			'Double',
			'Currency',
			'Decimal',
			'Double',
			'Integer',
			'2',
		]);
	});

	it('distinguishes overflow of typed expressions from Variant widening', async () => {
		const { printed } = await run(`Sub Main()
    Dim v As Variant, n As Integer
    n = 32767
    v = n
    Debug.Print TypeName(v + 1)
    On Error Resume Next
    v = n + 1
    Debug.Print CStr(Err.Number)
    Debug.Print TypeName(v)
End Sub
`);
		expect(printed).toEqual(['Long', '6', 'Integer']);
	});

	it('returns native numbers to JavaScript and preserves internal Variant function results', async () => {
		const source = `Public Function Price() As Variant
    Price = CCur(2.5)
End Function
Public Function Main() As Variant
    Dim v As Variant
    v = Price()
    Debug.Print TypeName(v)
    ActiveCell.Value = v
    Application.Record v
    Main = v
    Exit Function
End Function
`;
		const activeCell = { Value: undefined };
		const recorded: unknown[] = [];
		const { printed, value } = await run(source, 'Main', {
			ActiveCell: activeCell,
			Application: { Record: (v: unknown) => recorded.push(v) },
		});
		expect(printed).toEqual(['Currency']);
		expect(activeCell.Value).toBe(2.5);
		expect(recorded).toEqual([2.5]);
		expect(value).toBe(2.5);
		expect((await run(source, 'Price')).value).toBe(2.5);
	});
});
