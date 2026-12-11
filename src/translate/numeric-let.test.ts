import { expect, it } from 'vitest';
import { translateAndRun } from './test-support/run';

const modules = [
	{
		name: 'NumericLet',
		kind: 'standard',
		source: `Option Explicit
Public Sub Main()
    Dim text As String
    Dim yes As Boolean
    Dim no As Boolean
    Dim dateValue As Date
    Dim singleValue As Single
    Dim currencyValue As Currency
    text = 3.5
    yes = -2
    no = 0
    dateValue = 45000
    singleValue = 16777217
    currencyValue = 0.123456
    Debug.Print TypeName(text) & ":" & text
    Debug.Print TypeName(yes) & ":" & yes & ":" & no
    Debug.Print TypeName(dateValue) & ":" & Year(dateValue) & ":" & Month(dateValue) & ":" & Day(dateValue)
    Debug.Print CDbl(singleValue) = 16777216#
    Debug.Print currencyValue = 0.1235@
End Sub
`,
	},
] as const;

it('coerces numeric literals when a typed VBA assignment requires it', async () => {
	const { result, printed, error } = await translateAndRun(modules, 'NumericLet', 'Main');
	expect(result.diagnostics).toEqual([]);
	expect(result.modules[0]?.code).toContain('asSingle(16777217)');
	expect(error).toBeNull();
	const expected = ['String:3.5', 'Boolean:True:False', 'Date:2023:3:15', 'True', 'True'];
	expect(printed).toEqual(expected);
});
