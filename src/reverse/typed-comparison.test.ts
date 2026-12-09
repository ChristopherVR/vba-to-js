import { expect, it } from 'vitest';
import { translateAndRun } from '../translate/test-support/run';
import { reverseModules } from './index';
import { runVba } from './test-support/execute';

const entry = 'Compare';
const modules = [
	{
		name: entry,
		kind: 'standard',
		source: `Option Explicit
Option Compare Text

Private Function OrderValue(ByVal text As String, ByVal amount As Long) As String
    OrderValue = CStr(text < amount) & "|" & CStr(amount > text) & "|" & CStr(text = amount)
End Function

Private Function BadValue(ByVal text As String, ByVal amount As Long) As Boolean
    BadValue = (text = amount)
End Function

Private Function MatchAmount(ByVal amount As Long) As String
    Select Case amount
        Case "2" To "20"
            MatchAmount = "between"
        Case Else
            MatchAmount = "outside"
    End Select
End Function

Public Sub Main()
    Debug.Print OrderValue("2", 10)
    Debug.Print OrderValue("10", 10)
    Dim untypedText As Variant, untypedNumber As Variant
    untypedText = "2"
    untypedNumber = 10
    Debug.Print CStr(untypedText > untypedNumber)
    Dim typedNumber As Long
    typedNumber = 10
    Debug.Print CStr(untypedText < typedNumber)
    Debug.Print MatchAmount(10)
    Debug.Print CStr("Alpha" = "ALPHA")
    On Error Resume Next
    Dim ignored As Boolean
    ignored = BadValue("not numeric", 10)
    Debug.Print CStr(Err.Number)
End Sub`,
	},
] as const;

it('uses VBA coercion for typed String/number comparisons and retains Variant ordering', async () => {
	const expected = ['True|True|False', 'False|False|True', 'True', 'True', 'between', 'True', '13'];
	const { result, printed, error } = await translateAndRun(modules, entry, 'Main');
	expect(result.diagnostics).toEqual([]);
	expect(error).toBeNull();
	expect(printed).toEqual(expected);
	const restored = reverseModules(
		result.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
	);
	expect(restored.diagnostics).toEqual([]);
	expect(await runVba(restored.modules, 'Main')).toEqual({ lines: expected, error: null });
});
