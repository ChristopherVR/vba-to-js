import { expect, it } from 'vitest';
import { check } from './test-support/check-dispatch';

it('enters a broken For Each once without replacing its control variable', async () => {
	await check(
		`Option Explicit
Sub Main()
    Dim numbers() As Long, item As Variant
    item = "unchanged"
    On Error GoTo trapped
    For Each item In numbers
        Debug.Print item
    Next
    Debug.Print "done"
    Exit Sub
trapped:
    Debug.Print CStr(Err.Number)
    Resume Next
End Sub`,
		{},
		['92', 'unchanged', '92', 'done'],
	);
});

it('releases an array cursor at procedure exit even if a jump bypasses Next', async () => {
	await check(
		`Option Explicit
Private values() As Long
Private Sub LeaveEarly()
    Dim item As Variant
    On Error GoTo trapped
    For Each item In values
        Err.Raise 5
        Exit Sub
    Next
    Exit Sub
trapped:
    Resume Next
End Sub
Sub Main()
    ReDim values(1 To 2)
    LeaveEarly
    ReDim values(1 To 4)
    Debug.Print CStr(UBound(values))
End Sub`,
		{},
		['4'],
	);
});

it('retains a For Each cursor through a handler and continues after the failed statement', async () => {
	const code = await check(
		`Option Explicit
Sub Main()
    Dim item As Variant, n As Long
    On Error GoTo failed
    For Each item In Array(1, 2, 3)
        n = n + 1
        If n > 4 Then Exit Sub
        If item = 2 Then Err.Raise 5
        Debug.Print item & "/" & n
    Next item
    Exit Sub
failed:
    Debug.Print CStr(Err.Number)
    Resume Next
End Sub`,
		{},
		['1/1', '5', '2/2', '3/3'],
	);
	expect(code).toContain('For Each item In');
	expect(code).toContain('Next item');
});

it('keeps the With subject during a nested retry and computed GoSub', async () => {
	const code = await check(
		`Option Explicit
Private calls As Long
Private Function ChooseList(ByVal first As String) As Collection
    calls = calls + 1
    Dim result As New Collection
    result.Add first
    Set ChooseList = result
End Function
Sub Main()
    Dim index As Long
    On Error GoTo handler
    With ChooseList(first:="before")
        .Add "after"
        If calls > 1 Then Exit Sub
        Debug.Print .Item(index)
        On index GoSub report
        Debug.Print .Item(2)
    End With
    Exit Sub
report:
    Debug.Print "calls " & calls
    Return
handler:
    If index > 0 Then Exit Sub
    index = 1
    Resume
End Sub`,
		{},
		['before', 'calls 1', 'after'],
	);
	expect(code).toContain('With ChooseList(first:="before")');
	expect(code).not.toContain('Dim subject');
	expect(code).toContain('.Item(index)');
});

it('a With over a record follows whole-record assignment and a Resume label inside the block', async () => {
	const code = await check(
		`Option Explicit
Private Type Entry
    score As Long
End Type
Sub Main()
    Dim a As Entry, b As Entry
    b.score = 7
    On Error GoTo failed
    With a
        a = b
        Err.Raise 5
        Debug.Print "wrong"
readScore:
        .score = .score + 1
        Debug.Print CStr(.score)
    End With
    Debug.Print CStr(a.score)
    Exit Sub
failed:
    Resume readScore
End Sub`,
		{},
		['8', '8'],
	);
	expect(code).toContain('With a');
	expect(code).not.toContain('Dim subject');
	expect(code).toContain('.score');
});

it('unlocks a managed array on Exit For after Resume Next', async () => {
	await check(
		`Option Explicit
Sub Main()
    Dim numbers() As Long, item As Variant
    ReDim numbers(1 To 2)
    On Error GoTo trapped
    For Each item In numbers
        ReDim numbers(1 To 3)
        Exit For
    Next
    On Error GoTo 0
    ReDim numbers(1 To 4)
    Debug.Print CStr(UBound(numbers))
    Exit Sub
trapped:
    Debug.Print CStr(Err.Number)
    Resume Next
End Sub`,
		{},
		['10', '4'],
	);
});
