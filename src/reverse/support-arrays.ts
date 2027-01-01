// The support module's array and string procedures (see support.ts). A hand-written TypeScript
// array is a Variant holding a 0-based array; these procedures grow, shrink and copy one as
// TypeScript's array methods do, and give string positions from 0 as TypeScript does.
import { P, type SupportProcedure } from './support-procedure';

export const ARRAY_PROCEDURES: Readonly<Record<string, SupportProcedure>> = {
	ArrayLength: P(
		[],
		`' The number of items of an array (0 for one without bounds yet).
Public Function ArrayLength(ByRef arr As Variant) As Long
	If Not IsArray(arr) Then Exit Function
	On Error GoTo NoBounds
	ArrayLength = UBound(arr) - LBound(arr) + 1
	Exit Function
NoBounds:
	ArrayLength = 0
End Function`,
	),
	Length: P(
		['ArrayLength'],
		`' The length of a string, or the number of items of an array, Collection or Dictionary.
Public Function Length(ByRef value As Variant) As Long
	If IsArray(value) Then
		Length = ArrayLength(value)
	ElseIf IsObject(value) Then
		Length = value.Count
	Else
		Length = Len(value)
	End If
End Function`,
	),
	NewArray: P(
		[],
		`' A new array of n Empty items (new Array(n), the result of xs.map).
Public Function NewArray(ByVal n As Long) As Variant
	Dim out As Variant
	out = Array()
	If n > 0 Then ReDim out(0 To n - 1)
	NewArray = out
End Function`,
	),
	ArrayPush: P(
		['ArrayLength'],
		`' Appends items to an array (xs.push(a, b)) and gives back its new length.
Public Function ArrayPush(ByRef arr As Variant, ParamArray items() As Variant) As Long
	Dim n As Long, i As Long
	If Not IsArray(arr) Then arr = Array()
	n = ArrayLength(arr)
	For i = LBound(items) To UBound(items)
		If n = 0 Then
			ReDim arr(0 To 0)
		Else
			ReDim Preserve arr(LBound(arr) To UBound(arr) + 1)
		End If
		n = n + 1
		If IsObject(items(i)) Then
			Set arr(UBound(arr)) = items(i)
		Else
			arr(UBound(arr)) = items(i)
		End If
	Next
	ArrayPush = n
End Function`,
	),
	ArrayPop: P(
		['ArrayLength'],
		`' Removes the last item of an array (xs.pop()) and gives it back (Empty when there is none).
Public Function ArrayPop(ByRef arr As Variant) As Variant
	Dim n As Long
	n = ArrayLength(arr)
	If n = 0 Then Exit Function
	If IsObject(arr(UBound(arr))) Then
		Set ArrayPop = arr(UBound(arr))
	Else
		ArrayPop = arr(UBound(arr))
	End If
	If n = 1 Then
		arr = Array()
	Else
		ReDim Preserve arr(LBound(arr) To UBound(arr) - 1)
	End If
End Function`,
	),
	ArrayShift: P(
		['ArrayLength'],
		`' Removes the first item of an array (xs.shift()) and gives it back (Empty when there is none).
Public Function ArrayShift(ByRef arr As Variant) As Variant
	Dim n As Long, i As Long
	n = ArrayLength(arr)
	If n = 0 Then Exit Function
	If IsObject(arr(LBound(arr))) Then Set ArrayShift = arr(LBound(arr)) Else ArrayShift = arr(LBound(arr))
	For i = LBound(arr) To UBound(arr) - 1
		If IsObject(arr(i + 1)) Then Set arr(i) = arr(i + 1) Else arr(i) = arr(i + 1)
	Next
	If n = 1 Then
		arr = Array()
	Else
		ReDim Preserve arr(LBound(arr) To UBound(arr) - 1)
	End If
End Function`,
	),
	RestItems: P(
		['ArrayPush'],
		`' What a rest parameter gets: the arguments given, without the missing ones at the end.
Public Function RestItems(ParamArray items() As Variant) As Variant
	Dim out As Variant, n As Long, i As Long
	n = UBound(items)
	Do While n >= 0
		If Not IsMissing(items(n)) Or TypeName(items(n)) <> "Error" Then Exit Do
		n = n - 1
	Loop
	out = Array()
	For i = 0 To n
		If IsMissing(items(i)) And TypeName(items(i)) = "Error" Then ArrayPush out, Empty Else ArrayPush out, items(i)
	Next
	RestItems = out
End Function`,
	),
	HandOver: P(
		['LetAny'],
		`' The value itself, for a ParamArray that Excel would give the place it is in.
Public Function HandOver(ByVal value As Variant) As Variant
	LetAny HandOver, value
End Function`,
	),
	GivenItem: P(
		['ArrayLength', 'LetAny'],
		`' One argument of a call whose arguments are an array (f(...xs)): missing when there are fewer.
Public Function GivenItem(ByRef items As Variant, ByVal at As Long, Optional ByVal none As Variant) As Variant
	Dim out As Variant
	If at < ArrayLength(items) Then LetAny out, items(LBound(items) + at) Else out = none
	If IsObject(out) Then Set GivenItem = out Else GivenItem = out
End Function`,
	),
	ArrayUnshift: P(
		['ArrayConcat', 'ArrayLength'],
		`' Puts items at the start of an array (xs.unshift(a, b)) and gives back its new length.
Public Function ArrayUnshift(ByRef arr As Variant, ParamArray items() As Variant) As Long
	Dim front As Variant
	front = items
	arr = ArrayConcat(front, arr)
	ArrayUnshift = ArrayLength(arr)
End Function`,
	),
	ArraySplice: P(
		['ArrayLength', 'ArrayPush', 'Position'],
		`' Removes count items from position start of an array, puts items there (xs.splice(start,
' count, ...items)), and gives back the removed items. The items are one array.
Public Function ArraySplice(ByRef arr As Variant, ByVal startAt As Long, Optional ByVal count As Variant, Optional ByVal items As Variant) As Variant
	Dim n As Long, s As Long, c As Long, i As Long, removed As Variant, out As Variant
	n = ArrayLength(arr)
	s = Position(startAt, n, 0)
	If IsMissing(count) Then c = n - s Else c = count
	If c < 0 Then c = 0
	If c > n - s Then c = n - s
	removed = Array()
	out = Array()
	For i = 0 To s - 1
		ArrayPush out, arr(LBound(arr) + i)
	Next
	For i = s To s + c - 1
		ArrayPush removed, arr(LBound(arr) + i)
	Next
	If Not IsMissing(items) Then
		For i = LBound(items) To UBound(items)
			ArrayPush out, items(i)
		Next
	End If
	For i = s + c To n - 1
		ArrayPush out, arr(LBound(arr) + i)
	Next
	arr = out
	ArraySplice = removed
End Function`,
	),
	ArrayFill: P(
		['ArrayLength', 'Position'],
		`' Sets the items from start to end of an array to a value (xs.fill(value, start, end)).
Public Function ArrayFill(ByRef arr As Variant, ByVal value As Variant, Optional ByVal startAt As Variant, Optional ByVal endAt As Variant) As Variant
	Dim n As Long, i As Long
	n = ArrayLength(arr)
	For i = Position(startAt, n, 0) To Position(endAt, n, n) - 1
		If IsObject(value) Then Set arr(LBound(arr) + i) = value Else arr(LBound(arr) + i) = value
	Next
	ArrayFill = arr
End Function`,
	),
	ListPart: P(
		[],
		`' What a.concat(value) adds: the items of an array, or the value itself.
Public Function ListPart(ByVal value As Variant) As Variant
	If IsArray(value) Then ListPart = value Else ListPart = Array(value)
End Function`,
	),
	ArrayConcat: P(
		['ArrayPush'],
		`' A new array of the items of each part in turn ([...a, ...b], a.concat(b)): the items of an
' array, Collection or Dictionary (its keys), or the value itself.
Public Function ArrayConcat(ParamArray parts() As Variant) As Variant
	Dim out As Variant, i As Long, item As Variant
	out = Array()
	For i = LBound(parts) To UBound(parts)
		If IsArray(parts(i)) Or IsObject(parts(i)) Then
			For Each item In parts(i)
				ArrayPush out, item
			Next
		Else
			ArrayPush out, parts(i)
		End If
	Next
	ArrayConcat = out
End Function`,
	),
	ArraySlice: P(
		['ArrayLength', 'ArrayPush', 'Position'],
		`' A copy of part of an array (xs.slice(start, end)); a negative position counts from the end.
Public Function ArraySlice(ByRef arr As Variant, Optional ByVal startAt As Variant, Optional ByVal endAt As Variant) As Variant
	Dim out As Variant, n As Long, s As Long, e As Long, i As Long
	out = Array()
	n = ArrayLength(arr)
	s = Position(startAt, n, 0)
	e = Position(endAt, n, n)
	For i = s To e - 1
		ArrayPush out, arr(LBound(arr) + i)
	Next
	ArraySlice = out
End Function`,
	),
	ArrayIndexOf: P(
		['ArrayLength', 'Position', 'SameValue'],
		`' The position of the first match at or after fromIndex, or -1.
Public Function ArrayIndexOf(ByRef arr As Variant, ByVal value As Variant, Optional ByVal fromIndex As Variant) As Long
	Dim i As Long, size As Long
	ArrayIndexOf = -1
	size = ArrayLength(arr)
	If size = 0 Then Exit Function
	For i = Position(fromIndex, size, 0) To size - 1
		If SameValue(arr(LBound(arr) + i), value) Then
			ArrayIndexOf = i
			Exit Function
		End If
	Next
End Function`,
	),
	ArrayLastIndexOf: P(
		['ArrayLength', 'SameValue'],
		`' The position of the last match at or before fromIndex, or -1.
Public Function ArrayLastIndexOf(ByRef arr As Variant, ByVal value As Variant, Optional ByVal fromIndex As Variant) As Long
	Dim i As Long, size As Long, offset As Double
	ArrayLastIndexOf = -1
	size = ArrayLength(arr)
	If size = 0 Then Exit Function
	If IsMissing(fromIndex) Then
		offset = size - 1
	Else
		If Not IsEmpty(fromIndex) And Not IsNull(fromIndex) Then offset = Fix(CDbl(fromIndex))
		If offset < 0 Then offset = size + offset
		If offset < 0 Then Exit Function
		If offset >= size Then offset = size - 1
	End If
	For i = offset To 0 Step -1
		If SameValue(arr(LBound(arr) + i), value) Then
			' An index at zero is never negative zero, including after truncating a fraction.
			ArrayLastIndexOf = i + 0
			Exit Function
		End If
	Next
End Function`,
	),
	ArrayAt: P(
		['ArrayLength', 'ElementIndex'],
		`' The item at a position of an array (xs.at(i)); Empty when out of range.
Public Function ArrayAt(ByRef arr As Variant, Optional ByVal index As Variant) As Variant
	Dim i As Long
	i = ElementIndex(index, ArrayLength(arr), True)
	If i < 0 Then Exit Function
	If IsObject(arr(LBound(arr) + i)) Then Set ArrayAt = arr(LBound(arr) + i) Else ArrayAt = arr(LBound(arr) + i)
End Function`,
	),
	ArrayItem: P(
		['ArrayLength', 'ElementIndex'],
		`' The item at an index (xs[i]); Empty when the array has no such item.
Public Function ArrayItem(ByRef arr As Variant, ByVal index As Variant) As Variant
	Dim i As Long
	i = ElementIndex(index, ArrayLength(arr), False)
	If i < 0 Then Exit Function
	If IsObject(arr(LBound(arr) + i)) Then Set ArrayItem = arr(LBound(arr) + i) Else ArrayItem = arr(LBound(arr) + i)
End Function`,
	),
	ArrayPut: P(
		['ArrayLength', 'ArrayResize'],
		`' Stores an item (xs[i] = value), making the array longer when it has no such item yet.
Public Sub ArrayPut(ByRef arr As Variant, ByVal index As Long, ByVal value As Variant)
	If index >= ArrayLength(arr) Then ArrayResize arr, index + 1
	If IsObject(value) Then Set arr(LBound(arr) + index) = value Else arr(LBound(arr) + index) = value
End Sub`,
	),
	ArrayResize: P(
		['ArrayLength'],
		`' Gives an array n items (xs.length = n): the last ones go, or Empty ones are added.
Public Sub ArrayResize(ByRef arr As Variant, ByVal n As Long)
	If n = 0 Then
		arr = Array()
	ElseIf ArrayLength(arr) = 0 Then
		ReDim arr(0 To n - 1)
	Else
		ReDim Preserve arr(LBound(arr) To LBound(arr) + n - 1)
	End If
End Sub`,
	),
	ElementIndex: P(
		[],
		`' A finite zero-based element position, or -1 when outside the string or array.
Public Function ElementIndex(ByVal index As Variant, ByVal size As Long, ByVal fromEnd As Boolean) As Long
	Dim position As Double
	If Not IsMissing(index) And Not IsEmpty(index) And Not IsNull(index) Then position = Fix(CDbl(index))
	If fromEnd And position < 0 Then position = size + position
	ElementIndex = -1
	If position >= 0 And position < size Then ElementIndex = position
End Function`,
	),
	CaseValue: P(
		[],
		`' What a Select Case compares: undefined and null, as Null, fit no Case, and nor does a value of
' another kind than the Cases have ("5" is not 5).
Public Function CaseValue(ByVal value As Variant, Optional ByVal kind As String) As Variant
	If IsObject(value) Then
		CaseValue = Null
	ElseIf IsEmpty(value) Or IsArray(value) Then
		CaseValue = Null
	ElseIf kind = "" Then
		CaseValue = value
	ElseIf kind = IIf(VarType(value) = vbString, "string", IIf(VarType(value) = vbBoolean, "boolean", "number")) Then
		CaseValue = value
	Else
		CaseValue = Null
	End If
End Function`,
	),
	SameValue: P(
		['ArrayLength', 'IsNullValue'],
		`' Whether two values are equal as TypeScript's === tells: objects by identity, a string only to
' a string, a boolean only to a boolean, null (Null or Nothing) only to null. An array of VBA is a
' copy, so two that hold the same are taken for one.
Public Function SameValue(ByVal a As Variant, ByVal b As Variant) As Boolean
	Dim i As Long
	If IsNullValue(a) Or IsNullValue(b) Then
		SameValue = IsNullValue(a) And IsNullValue(b)
	ElseIf IsObject(a) Or IsObject(b) Then
		If IsObject(a) And IsObject(b) Then SameValue = a Is b
	ElseIf IsArray(a) And IsArray(b) Then
		If ArrayLength(a) <> ArrayLength(b) Then Exit Function
		For i = 0 To ArrayLength(a) - 1
			If Not SameValue(a(LBound(a) + i), b(LBound(b) + i)) Then Exit Function
		Next
		SameValue = True
	ElseIf IsArray(a) Or IsArray(b) Then
		SameValue = False
	ElseIf (VarType(a) = vbString) = (VarType(b) = vbString) And (VarType(a) = vbBoolean) = (VarType(b) = vbBoolean) And IsEmpty(a) = IsEmpty(b) Then
		SameValue = (a = b)
	End If
End Function`,
	),
	ArrayReverse: P(
		['ArrayLength', 'ArrayPush'],
		`' Reverses the items of an array in place (xs.reverse()) and gives the array back.
Public Function ArrayReverse(ByRef arr As Variant) As Variant
	Dim out As Variant, i As Long
	out = Array()
	For i = ArrayLength(arr) - 1 To 0 Step -1
		ArrayPush out, arr(LBound(arr) + i)
	Next
	arr = out
	ArrayReverse = out
End Function`,
	),
	Position: P(
		[],
		`' Truncate before interpreting a negative offset and clamp before narrowing to Long.
' For substring, negative positions clamp to zero instead of counting from the end.
Public Function Position(ByVal value As Variant, ByVal n As Long, ByVal fallback As Long, Optional ByVal countFromEnd As Boolean = True) As Long
	Dim offset As Double
	If IsMissing(value) Or IsEmpty(value) Then
		Position = fallback
		Exit Function
	End If
	If IsNull(value) Then Exit Function
	offset = Fix(CDbl(value))
	If countFromEnd And offset < 0 Then offset = n + offset
	If offset >= n Then
		Position = n
	ElseIf offset > 0 Then
		Position = offset
	End If
End Function`,
	),
	MaxOf: P(
		[],
		`' The largest of the values (Math.max), looking inside arrays and Sets. Of none it is the smallest number,
' for -Infinity; with a Null among them it is Null, for NaN.
Public Function MaxOf(ParamArray values() As Variant) As Variant
	Dim v As Variant, item As Variant, started As Boolean
	For Each v In values
		If IsArray(v) Or IsObject(v) Then
			For Each item In v
				If IsNull(item) Then MaxOf = Null: Exit Function
				If Not started Or item > MaxOf Then MaxOf = item: started = True
			Next
		ElseIf IsNull(v) Then
			MaxOf = Null: Exit Function
		ElseIf Not started Or v > MaxOf Then
			MaxOf = v: started = True
		End If
	Next
	If Not started Then MaxOf = -1.79769313486231E+308
End Function`,
	),
	MinOf: P(
		[],
		`' The smallest of the values (Math.min), looking inside arrays and Sets. Of none it is the largest number,
' for Infinity; with a Null among them it is Null, for NaN.
Public Function MinOf(ParamArray values() As Variant) As Variant
	Dim v As Variant, item As Variant, started As Boolean
	For Each v In values
		If IsArray(v) Or IsObject(v) Then
			For Each item In v
				If IsNull(item) Then MinOf = Null: Exit Function
				If Not started Or item < MinOf Then MinOf = item: started = True
			Next
		ElseIf IsNull(v) Then
			MinOf = Null: Exit Function
		ElseIf Not started Or v < MinOf Then
			MinOf = v: started = True
		End If
	Next
	If Not started Then MinOf = 1.79769313486231E+308
End Function`,
	),
};
