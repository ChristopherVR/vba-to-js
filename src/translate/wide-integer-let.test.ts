import { expect, it } from 'vitest';
import { translateAndRun } from './test-support/run';

it('rounds fractional literals in wide integer VBA assignments', async () => {
	const { result, printed, error } = await translateAndRun(
		[
			{
				name: 'WideIntegers',
				kind: 'standard',
				source: `Option Explicit
Public Sub Main()
    Dim wide As LongLong
    Dim ptr As LongPtr
    wide = 3.6
    ptr = -2.6
    Debug.Print CStr(wide) & ":" & CStr(ptr)
    wide = -0.1
    ptr = 7
    Debug.Print CStr(wide) & ":" & CStr(ptr)
End Sub
`,
			},
		],
		'WideIntegers',
		'Main',
	);
	expect(result.diagnostics).toEqual([]);
	expect(error).toBeNull();
	expect(printed).toEqual(['4:-3', '0:7']);
});
