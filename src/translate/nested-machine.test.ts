import { expect, it } from 'vitest';
import { check } from './test-support/check-dispatch';

it('keeps source variables and labels distinct from internal state names', async () => {
	const code = await check(
		`Option Explicit
Sub Main()
    Dim state As Long, handler As Long, handling As Long, returns As Long
    state = 3
    handling = 4
    handler = 5
    returns = 6
    GoTo start
    Debug.Print "miss"
start:
    If state = 3 Then
        GoSub return1
        Debug.Print state & ":" & handler & ":" & handling & ":" & returns
    End If
    Exit Sub
return1:
    state = state + 1
    Return
End Sub`,
		{},
		['4:5:4:6'],
	);
	expect(code).toContain('start:');
});

it('retries only the faulting statement inside an If and Select within a counted loop', async () => {
	const code = await check(
		`Option Explicit
Sub Main()
    Dim i As Long, d As Long, n As Long
    On Error GoTo fixup
    For i = 1 To 3
        Select Case i
            Case 1, 3
                Debug.Print "outer " & i
            Case Is >= 2
                n = n + 1
                If n = 1 Then
                    Debug.Print "before " & i
20                  Debug.Print CStr(12 / d)
                    Debug.Print "after " & i
                Else
                    Debug.Print "replayed"
                End If
            Case Else
                Debug.Print "other"
        End Select
    Next i
    Exit Sub
fixup:
    Debug.Print Erl & ":" & Err.Number
    d = 3
    Resume
End Sub`,
		{},
		['outer 1', 'before 2', '20:11', '4', 'after 2', 'outer 3'],
	);
	expect(code).toContain('Select Case i');
	expect(code).toContain('Next i');
});

it('resumes after a failed case subject and inside a failing case test', async () => {
	await check(
		`Option Explicit
Sub Main()
    Dim n As Long, count As Long
    On Error GoTo failed
    Select Case 5 / n
        Case Else
            Debug.Print "wrong"
    End Select
    Select Case 3
        Case 1 To 2
            Debug.Print "wrong"
        Case 5 / n
            Debug.Print "body"
            Err.Raise 7
            Debug.Print "after"
    End Select
    Exit Sub
failed:
    count = count + 1
    Debug.Print Err.Number & ":" & count
    Resume Next
End Sub`,
		{},
		['11:1', '11:2', 'body', '7:3', 'after'],
	);
});

it('keeps the current iteration and evaluates the step only on entry', async () => {
	await check(
		`Option Explicit
Sub Main()
    Dim i As Long, delta As Long, n As Long
    delta = -1
    On Error GoTo handler
    For i = 2 To 1 Step delta
        delta = 0
        Do
            n = n + 1
            If n > 4 Then Exit Sub
            If i = 2 Then
                Err.Raise 5
                Debug.Print "continued " & i
            ElseIf i = 1 Then
                Debug.Print "last"
                Exit Do
            End If
        Loop Until n > 0
    Next
    Debug.Print CStr(i)
    Exit Sub
handler:
    Debug.Print CStr(Err.Number)
    If n > 3 Then Exit Sub
    Resume Next
End Sub`,
		{},
		['5', 'continued 2', 'last', '0'],
	);
});

it('jumps into a branch and returns to a nested GoSub caller with the correct label case', async () => {
	await check(
		`Option Explicit
Sub Main()
    Dim n As Long
    GoTo inside
    If False Then
        Debug.Print "never"
Inside:
        Do While n < 2
            n = n + 1
            GoSub emit
            Debug.Print "back " & n
        Loop
    End If
    Exit Sub
Emit:
    Debug.Print "run " & n
    Return
End Sub`,
		{},
		['run 1', 'back 1', 'run 2', 'back 2'],
	);
});
