import { expect, it } from 'vitest';
import { translateAndRun } from '../translate/test-support/run';
import { reverseModules } from './index';
import { runVba } from './test-support/execute';

const modules = [
	{
		name: 'SingleCompare',
		kind: 'standard',
		source: `Option Explicit

Public Sub Main()
    Dim small As Single, precise As Double
    small = CSng(0.1)
    precise = 0.1
    Debug.Print CStr(CSng(0.1) = 0.1)
    Debug.Print CStr(small = precise) & "|" & CStr(precise >= small)
    Debug.Print CStr(0.1! = CDbl(0.1))
    Debug.Print CStr(CSng(16777216) = CLng(16777217))
    Debug.Print CStr(CSng(0.1) < 0.10001)
    Select Case small
        Case 0.1
            Debug.Print "same"
        Case 0.2
            Debug.Print "second"
        Case Else
            Debug.Print "other"
    End Select
End Sub`,
	},
] as const;

it('compares Single with Double at Single precision without changing Long comparisons', async () => {
	const expected = ['True', 'True|True', 'True', 'False', 'True', 'same'];
	const { result, printed, error } = await translateAndRun(modules, 'SingleCompare', 'Main');
	expect(result.diagnostics).toEqual([]);
	expect(error).toBeNull();
	expect(printed).toEqual(expected);
	const restored = reverseModules(
		result.modules.map((module) => ({ fileName: module.fileName, source: module.code })),
	);
	expect(restored.diagnostics).toEqual([]);
	expect(await runVba(restored.modules, 'Main')).toEqual({ lines: expected, error: null });
});
