import { describe, expect, it } from 'vitest';
import { printed, runVba } from '../test-support/run-vba';

const main = (body: string, extra = ''): string => `${extra}\nSub Main()\n${body}\nEnd Sub\n`;

describe('statements', () => {
	it('runs If, ElseIf and Else', async () => {
		const src = main(`Dim i As Long
For i = 1 To 3
  If i = 1 Then
    Debug.Print "one"
  ElseIf i = 2 Then
    Debug.Print "two"
  Else
    Debug.Print "many"
  End If
Next`);
		expect(await printed(src)).toEqual(['one', 'two', 'many']);
	});

	it('runs Select Case with values, ranges, Is and Else', async () => {
		const src = main(`Dim v As Variant
For Each v In Array(1, 5, 12, 0)
  Select Case v
    Case 1, 2: Debug.Print "small"
    Case 3 To 9: Debug.Print "mid"
    Case Is >= 10: Debug.Print "big"
    Case Else: Debug.Print "other"
  End Select
Next`);
		expect(await printed(src)).toEqual(['small', 'mid', 'big', 'other']);
	});

	it('runs For with negative and computed steps, and Exit For', async () => {
		const src = main(`Dim i As Integer, s As String, st As Integer
For i = 5 To 1 Step -2: s = s & i: Next
st = 3
For i = 0 To 9 Step st
  If i > 6 Then Exit For
  s = s & "," & i
Next
Debug.Print s, i`);
		expect(await printed(src)).toEqual(['531,0,3,6      9 ']);
	});

	it('runs a Variant For counter and leaves it one step past the end', async () => {
		expect(await printed(main('Dim v\nFor v = 1.5 To 3: Next\nDebug.Print v'))).toEqual([' 3.5 ']);
	});

	it('runs Do While, Do Until, Loop While, While Wend and Exit Do', async () => {
		const src = main(`Dim n As Long
Do While n < 3: n = n + 1: Loop
Do Until n >= 6: n = n + 1: Loop
Do: n = n + 1: Loop While n < 8
While n < 10: n = n + 1: Wend
Do
  n = n + 1
  If n = 12 Then Exit Do
Loop
Debug.Print n`);
		expect(await printed(src)).toEqual([' 12 ']);
	});

	it('overflows Integer and Long arithmetic like VBA', async () => {
		const r = await runVba(main('Dim i As Integer\ni = 32767\ni = i + 1'));
		expect(r.result.error?.number).toBe(6);
		const l = await runVba(main('Dim l As Long\nl = 2147483647\nl = l * 2'));
		expect(l.result.error?.number).toBe(6);
	});

	it('jumps with GoTo, GoSub and Return', async () => {
		const src = main(`Dim n As Integer
  GoSub Twice
  GoSub Twice
  If n < 10 Then GoTo Done
  Debug.Print "skipped"
Done:
  Debug.Print n
  Exit Sub
Twice:
  n = n + 2
  Return`);
		expect(await printed(src)).toEqual([' 4 ']);
	});

	it('traps errors with On Error Resume Next and On Error GoTo', async () => {
		const src = main(`Dim x As Long
  On Error Resume Next
  x = 1 / 0
  Debug.Print Err.Number
  On Error GoTo Handler
  Err.Raise 1001, , "custom"
  Debug.Print "after"
  Exit Sub
Handler:
  Debug.Print Err.Number; Err.Description
  Resume Next`);
		expect(await printed(src)).toEqual([' 11 ', ' 1001 custom', 'after']);
	});

	it('leaves a For loop whose Next overflows under Resume Next (Excel: 32767 6)', async () => {
		const src = main(`On Error Resume Next
Dim i As Integer
For i = 32760 To 32767
Next
Debug.Print i; Err.Number`);
		const r = await runVba(src, 'Main', { limits: { maxSteps: 1e6 } });
		expect(r.result.ok).toBe(true);
		expect(r.output).toEqual([' 32767  6 ']);
	});

	it('reports the line of the error in Erl, not the last line the handler passed', async () => {
		const src = `Sub Main()
10 On Error GoTo h
20 Debug.Print 1 / 0
30 Exit Sub
h:
40 Debug.Print Erl
50 Resume Next
End Sub`;
		expect(await printed(src)).toEqual([' 20 ']);
	});

	it('reports a construct that cannot be compiled at its own line', async () => {
		const src = main(`Dim a(2) As Long
If 1 Then
For a(1) = 1 To 2
Next
End If`);
		const r = await runVba(src);
		expect(r.diagnostics).toEqual([
			"Module1 5: Variable required - can't assign to this expression",
		]);
		expect(r.result.error).toMatchObject({ number: 0, line: 5 });
	});

	it('reports an untrapped error with its module and line', async () => {
		const r = await runVba(main('Dim a(2) As Long\na(5) = 1'));
		expect(r.result.ok).toBe(false);
		expect(r.result.error).toMatchObject({ number: 9, module: 'Module1', line: 4 });
	});

	it('stops with End and resets module state', async () => {
		const src = `Dim counter As Long\nSub Main()\ncounter = counter + 1\nDebug.Print counter\nIf counter = 2 Then End\nEnd Sub\n`;
		const r = await runVba(src);
		expect(r.result.ok).toBe(true);
		expect(r.output).toEqual([' 1 ']);
	});

	it('halts at Stop', async () => {
		const r = await runVba(main('Debug.Print "a"\nStop\nDebug.Print "b"'));
		expect(r.result).toMatchObject({ ok: true, status: 'stop' });
		expect(r.output).toEqual(['a']);
	});

	it('runs With blocks on UDTs and Debug.Print separators', async () => {
		const src = `Type Pt\n  X As Long\n  Y As Long\nEnd Type\n${main(`Dim p As Pt
With p
  .X = 3
  .Y = .X * 2
End With
Debug.Print p.X; p.Y, "z"`)}`;
		expect(await printed(src)).toEqual([' 3  6         z']);
	});

	it('raises 91 for a member of a record block whose subject failed', async () => {
		const out = await printed(`Type R
  N As Long
End Type
Function Rec() As R
  Err.Raise 6
End Function
Sub Main()
  On Error Resume Next
  With Rec()
    Err.Clear
    Debug.Print .N
    Debug.Print Err.Number: Err.Clear
    .N = 5: Debug.Print Err.Number
  End With
End Sub`);
		expect(out).toEqual([' 91 ', ' 91 ']);
	});

	it('resizes arrays with ReDim Preserve and Erase', async () => {
		const src = main(`Dim a() As String, i As Long
ReDim a(1 To 2)
a(1) = "x": a(2) = "y"
ReDim Preserve a(1 To 3)
a(3) = "z"
Dim t As String
For i = LBound(a) To UBound(a): t = t & a(i): Next
Debug.Print t
Erase a
On Error Resume Next
i = UBound(a)
Debug.Print Err.Number`);
		expect(await printed(src)).toEqual(['xyz', ' 9 ']);
	});

	it('updates strings with Mid, LSet and RSet statements', async () => {
		const src = main(`Dim s As String
s = "abcdef"
Mid(s, 2, 2) = "XY"
Debug.Print s
s = "12345"
LSet s = "ab"
Debug.Print "[" & s & "]"
RSet s = "ab"
Debug.Print "[" & s & "]"`);
		expect(await printed(src)).toEqual(['aXYdef', '[ab   ]', '[   ab]']);
	});

	it('raises 6 for an out-of-range typed conversion and 13 from a Variant', async () => {
		const src = main(`Dim x, d As Date
On Error Resume Next
d = CDate(3000000)
Debug.Print Err.Number
Err.Clear
x = 3000000
d = CDate(x)
Debug.Print Err.Number`);
		expect(await printed(src)).toEqual([' 6 ', ' 13 ']);
	});
});
