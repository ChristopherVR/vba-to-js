import { expect, it } from 'vitest';
import { reverseModules } from '../reverse/index';
import { runVba } from '../reverse/test-support/execute';
import { translateAndRun } from './test-support/run';

it('matches Excel week numbers before and after the OLE midnight rounding threshold', async () => {
	const modules = [
		{
			name: 'Dates',
			kind: 'standard',
			source: `Option Explicit
Public Function Observe() As String
    Dim lateDec As Date, beforeThreshold As Date, lateDecLeap As Date, beforeEpoch As Date
    lateDec = CDate(CDbl(DateSerial(2023, 12, 31)) + 0.999999999)
    beforeThreshold = CDate(CDbl(DateSerial(2023, 12, 31)) + 0.99999)
    lateDecLeap = CDate(CDbl(DateSerial(2024, 12, 30)) + 0.999999999)
    beforeEpoch = CDate(CDbl(DateSerial(1898, 12, 31)) - 0.999999999)
    Observe = CStr(DatePart("ww", lateDec, 1, 1)) & "|" & CStr(DatePart("ww", lateDec, 2, 2)) & "|" & CStr(DatePart("ww", beforeThreshold, 1, 1)) & "|" & CStr(DatePart("ww", lateDecLeap, 3, 1)) & "|" & CStr(DatePart("ww", beforeEpoch, 1, 1)) & "|" & CStr(DatePart("w", lateDec, 1, 1))
End Function
Public Sub Main()
    Debug.Print Observe()
End Sub
`,
		},
	] as const;
	const expected = ['1|1|53|54|1|2'];
	const { result, printed, error } = await translateAndRun(modules, 'Dates', 'Main');
	expect(error).toBeNull();
	expect(printed).toEqual(expected);

	const restored = reverseModules(
		result.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
	);
	expect(restored.diagnostics).toEqual([]);
	expect(await runVba(restored.modules, 'Main')).toEqual({ lines: expected, error: null });
});
