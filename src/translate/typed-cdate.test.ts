import { expect, it } from 'vitest';
import { reverseModules } from '../reverse/index';
import { runVba } from '../reverse/test-support/execute';
import { translateAndRun } from './test-support/run';

it('preserves CDate overflow for typed operands without changing Variant errors', async () => {
	const modules = [
		{
			name: 'Dates',
			kind: 'standard',
			source: `Option Explicit
Private Function AboveRange() As Double
    Debug.Print "once"
    AboveRange = 3000000
End Function

Public Sub Main()
    Dim typed As Double, boxed As Variant, result As Date
    typed = 3000000
    boxed = typed
    On Error Resume Next
    result = CDate(AboveRange())
    Debug.Print CStr(Err.Number)
    Err.Clear
    result = CDate((typed))
    Debug.Print CStr(Err.Number)
    Err.Clear
    result = CDate(boxed)
    Debug.Print CStr(Err.Number)
    Err.Clear
    result = CDate(2.5)
    Debug.Print Format$(result, "yyyy-mm-dd hh:nn:ss")
End Sub
`,
		},
	] as const;
	const { result, printed, error } = await translateAndRun(modules, 'Dates', 'Main');
	expect(error).toBeNull();
	const expected = ['once', '6', '6', '13', '1900-01-01 12:00:00'];
	expect(printed).toEqual(expected);
	const restored = reverseModules(
		result.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
	);
	expect(restored.diagnostics).toEqual([]);
	expect(await runVba(restored.modules, 'Main')).toEqual({ lines: expected, error: null });
});
