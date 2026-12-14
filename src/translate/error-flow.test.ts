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

	it('checks intermediate arithmetic before widening and preserves a failed assignment', async () => {
		await check(
			`Sub Main()
    Dim a As Integer, b As Integer, product As Long
    On Error Resume Next
    product = 42
    a = 200
    b = 200
    product = a * b
    Debug.Print "overflow " & Err.Number & " " & product
    Err.Clear
    product = CLng(a) * b
    Debug.Print "widened " & Err.Number & " " & product
    a = -32768
    a = -a
    Debug.Print "negate " & Err.Number & " " & a
End Sub
`,
			['overflow 6 42', 'widened 0 40000', 'negate 6 -32768'],
		);
	});

	it('raises VBA errors on late-bound Nothing and invalid Collection argument counts', async () => {
		await check(
			`Sub Main()
    Dim o As Object, s As String
    On Error Resume Next
    s = o.Name
    Debug.Print CStr(Err.Number)
    Err.Clear
    Set o = New Collection
    o.Add
    Debug.Print CStr(Err.Number)
    Err.Clear
    o.Add 1, "a", 1, 2, 3
    Debug.Print CStr(Err.Number)
    Debug.Print CStr(o.Count)
End Sub
`,
			['91', '450', '450', '0'],
		);
	});

	it('retains the final Variant subtype and traps the overflowing Next before storing', async () => {
		await check(
			`Sub Main()
    Dim v As Variant, b As Byte, i As Integer, n As Long
    For v = 1 To 2.5 Step 0.5
    Next
    Debug.Print TypeName(v) & " " & v
    On Error Resume Next
    For b = 250 To 254 Step 2
    Next
    Debug.Print CStr(Err.Number) & " " & b
    Err.Clear
    For i = -32767 To -32768 Step -1
    Next
    Debug.Print CStr(Err.Number) & " " & i
    Err.Clear
    For n = 2147483647 To 2147483647
    Next
    Debug.Print CStr(Err.Number) & " " & n
End Sub
`,
			['Double 3', '6 254', '6 -32768', '6 2147483647'],
		);
	});

	it('propagates a recursive GoSub overflow past the exhausted procedure to its caller', async () => {
		await check(
			`Sub Recurse()
    On Error GoTo localHandler
again:
    GoSub again
    Exit Sub
localHandler:
    Debug.Print "unreachable"
End Sub
Sub Main()
    On Error Resume Next
    Recurse
    Debug.Print CStr(Err.Number)
End Sub
`,
			['28'],
		);
	});
});
