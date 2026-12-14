import { describe, expect, it } from 'vitest';
import { reverseModules } from '../reverse/index';
import { runVba } from '../reverse/test-support/execute';
import { translateAndRun } from './test-support/run';

async function check(source: string, lines: string[]) {
	const { result, error, printed } = await translateAndRun(
		[{ name: 'M', kind: 'standard', source }],
		'M',
		'Main',
	);
	expect(result.diagnostics).toEqual([]);
	expect(error).toBeNull();
	expect(printed).toEqual(lines);
	const back = reverseModules(
		result.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
	);
	expect(back.diagnostics).toEqual([]);
	expect(await runVba(back.modules, 'Main')).toEqual({ lines, error: null });
}

describe('translated error handlers', () => {
	it('retries the failing statement, preserving the caller line across a numbered handler', async () => {
		await check(
			`Sub Main()
    Dim divisor As Integer
    On Error GoTo repair
10  Debug.Print "once"
20  Debug.Print CStr(8 / divisor)
30  Debug.Print "after " & Erl & " " & Err.Number
    Exit Sub
repair:
100 Debug.Print "fault " & Erl & " " & Err.Number
    divisor = 2
    Resume
End Sub
`,
			['once', 'fault 20 11', '4', 'after 0 0'],
		);
	});

	it('continues at the next statement of the current loop iteration', async () => {
		await check(
			`Sub Main()
    Dim i As Long, count As Long
    On Error GoTo skipped
    For i = 1 To 3
        If i = 2 Then Err.Raise 6
        Debug.Print "item " & i & " " & Err.Number
    Next
    Debug.Print "skipped " & count
    Exit Sub
skipped:
    count = count + 1
    Debug.Print "caught " & i & " " & Err.Number
    Resume Next
End Sub
`,
			['item 1 0', 'caught 2 6', 'item 2 0', 'item 3 0', 'skipped 1'],
		);
	});

	it('propagates an error raised in an active handler despite a new handler mode', async () => {
		await check(
			`Sub RaiseAgain()
    On Error GoTo handle
    Err.Raise 5
    Exit Sub
handle:
    On Error Resume Next
    Err.Raise 6
    Debug.Print "unreachable"
End Sub
Sub Main()
    On Error Resume Next
    RaiseAgain
    Debug.Print "caller " & Err.Number
End Sub
`,
			['caller 6'],
		);
	});
});
