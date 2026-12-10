import { expect, it } from 'vitest';
import { translateAndRun } from './test-support/run';

it.each([
	['False And (10 / divisor > 2)', 11],
	['True Or (numbers(2) = 1)', 9],
	['False And (CLng("not a number") = 0)', 13],
] as const)('evaluates both operands of %s and raises VBA error %s', async (expression, code) => {
	const source = `Option Explicit
Public Sub Main()
    Dim divisor As Long, numbers(0 To 1) As Long, result As Boolean
    On Error GoTo Failed
    result = ${expression}
    Debug.Print "no error"
    Exit Sub
Failed:
    Debug.Print Err.Number
End Sub
`;
	const { result, error, printed } = await translateAndRun(
		[{ name: 'Logic', kind: 'standard', source }],
		'Logic',
		'Main',
	);
	expect(result.diagnostics).toEqual([]);
	expect(error).toBeNull();
	expect(printed.map((line) => line.trim())).toEqual([String(code)]);
});
