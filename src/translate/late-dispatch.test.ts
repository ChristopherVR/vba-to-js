// Data-only calls observed in a blank workbook on desktop Excel 16.0.20625.
import { expect, it } from 'vitest';
import { check } from './test-support/check-dispatch';

const worker = `Public Function Pair(ByRef first As Long, ByRef second As Long) As Long
    first = first + 2
    second = second + first
    Pair = second
End Function
Public Function Tweak(ByRef num As Long, Optional ByVal amount As Long = 2, Optional ByVal factor As Long = 1) As Long
    num = num * factor + amount
    Tweak = num
End Function`;

it('places Object arguments after evaluation and keeps named, mixed and copied aliases distinct', async () => {
	const back = await check(
		`Option Explicit
Private RunTrace As String
Private Function Mark(ByVal id As Long) As Long
    RunTrace = RunTrace & CStr(id)
    Mark = id
End Function
Sub Main()
    Dim obj As Object, n As Long, items(2) As Long, result As Long
    Set obj = New CalcWorker
    n = 3
    result = obj.Tweak(factor:=Mark(9), amount:=Mark(6), num:=n)
    Debug.Print CStr(result) & ":" & CStr(n) & ":" & RunTrace
    n = 3
    result = obj.Pair(second:=n, first:=n)
    Debug.Print CStr(result) & ":" & CStr(n)
    n = 3
    result = obj.Pair(n, second:=n)
    Debug.Print CStr(result) & ":" & CStr(n)
    n = 3
    result = obj.Pair(first:=n, second:=(n))
    Debug.Print CStr(result) & ":" & CStr(n)
    items(1) = 3
    result = obj.Tweak(NuM:=items(1))
    Debug.Print CStr(result) & ":" & CStr(items(1))
    n = 3
    result = obj.Tweak(n, , 2)
    Debug.Print CStr(result) & ":" & CStr(n)
End Sub`,
		{ CalcWorker: worker },
		['33:33:96', '10:10', '10:10', '8:5', '5:5', '8:8'],
	);
	expect(back).toContain('obj.Pair(first:=n, second:=(n))');
	expect(back).toContain('obj.Tweak(NuM:=items(1))');
});

it('checks argument names and required slots before invoking a late method', async () => {
	await check(
		`Sub Main()
    Dim obj As Object, n As Long
    Set obj = New CalcWorker
    On Error Resume Next
    obj.Tweak amount:=2
    Debug.Print CStr(Err.Number)
    Err.Clear
    obj.Tweak , amount:=2
    Debug.Print CStr(Err.Number)
    Err.Clear
    obj.Pair second:=n
    Debug.Print CStr(Err.Number)
    Err.Clear
    obj.Tweak wrong:=n
    Debug.Print CStr(Err.Number)
    Err.Clear
    obj.Tweak n, num:=n
    Debug.Print CStr(Err.Number)
    Debug.Print CStr(n)
End Sub`,
		{ CalcWorker: worker },
		['450', '449', '449', '448', '448', '0'],
	);
});

it('writes through named and positional whole-array replacements on Object calls', async () => {
	await check(
		`Sub Main()
    Dim obj As Object, items() As Long, bag As Variant
    Set obj = New CalcWorker
    ReDim items(1 To 2)
    items(1) = 3
    obj.Grow nums:=items
    Debug.Print CStr(UBound(items)) & ":" & CStr(items(1))
    obj.Swap nums:=items
    Debug.Print CStr(UBound(items)) & ":" & CStr(items(1))
    ReDim items(1 To 2)
    obj.Swap items
    Debug.Print CStr(UBound(items)) & ":" & CStr(items(1))
    bag = Array(3, 4)
    obj.SetBag bag:=bag
    Debug.Print CStr(UBound(bag)) & ":" & CStr(bag(1))
    bag = Array(3, 4)
    obj.SetBag bag
    Debug.Print CStr(UBound(bag)) & ":" & CStr(bag(1))
End Sub`,
		{
			CalcWorker: `Public Sub Grow(ByRef nums() As Long)
    ReDim Preserve nums(1 To 3)
    nums(3) = 9
End Sub
Public Sub Swap(ByRef nums() As Long)
    Dim scratch() As Long
    ReDim scratch(1 To 3)
    scratch(1) = 9
    nums = scratch
End Sub
Public Sub SetBag(ByRef bag As Variant)
    bag = Array(20, 30, 40)
End Sub`,
		},
		['3:3', '3:9', '3:9', '2:30', '2:30'],
	);
});

it('evaluates named property indices before the assigned value and writes through index storage', async () => {
	const back = await check(
		`Option Explicit
Private RunTrace As String
Private Function Mark(ByVal id As Long) As Long
    RunTrace = RunTrace & CStr(id)
    Mark = id
End Function
Public Sub Main()
    Dim obj As Object, n As Long
    Set obj = New CalcWorker
    n = 3
    obj.Y(more:=Mark(2), num:=n) = Mark(5)
    Debug.Print CStr(n) & ":" & CStr(obj.Y(1, 1)) & ":" & RunTrace
    On Error Resume Next
    obj.Y(more:=2) = 3
    Debug.Print CStr(Err.Number)
End Sub`,
		{
			CalcWorker: `Private saved As Long
Public Property Get Y(ByRef num As Long, ByVal more As Long) As Long
    Y = saved
End Property
Public Property Let Y(ByRef num As Long, ByVal more As Long, ByVal nextValue As Long)
    num = num + 1
    saved = num * more + nextValue
End Property`,
		},
		['4:13:25', '449'],
	);
	expect(back).toContain('obj.Y(more:=Mark(2), num:=n) = Mark(5)');
});

it('distinguishes named Set on a read-only property from a Let through the getter', async () => {
	const back = await check(
		`Sub Main()
    Dim obj As Object
    Set obj = New CalcWorker
    On Error Resume Next
    Set obj.N(i:=3) = Nothing
    Debug.Print CStr(Err.Number)
    Err.Clear
    Set obj.Plain = Nothing
    Debug.Print CStr(Err.Number)
    Err.Clear
    obj.N(3) = 2
    Debug.Print CStr(Err.Number)
End Sub`,
		{
			CalcWorker: `Public Property Get N(ByVal i As Long) As Long
    N = i
End Property
Public Property Get Plain() As Long
    Plain = 2
End Property`,
		},
		['450', '450', '451'],
	);
	expect(back).toContain('Set obj.Plain = Nothing');
});
