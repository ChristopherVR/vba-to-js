// The support module's procedures for typed arrays (`Uint8Array`), which are plain arrays in VBA.
import { P, type SupportProcedure } from './support-procedure';

export const TYPED_PROCEDURES: Readonly<Record<string, SupportProcedure>> = {
	TypedNew: P(
		['NewArray', 'TypedValue'],
		`' The numbers of a typed array (new Uint8Array(from)): so many zeros, or those of a list, made to fit.
Public Function TypedNew(ByVal kind As String, ByVal from As Variant) As Variant
	Dim out As Variant, item As Variant, n As Long
	If IsArray(from) Or IsObject(from) Then
		For Each item In from
			n = n + 1
		Next
		out = NewArray(n)
		n = 0
		For Each item In from
			out(n) = TypedValue(kind, item)
			n = n + 1
		Next
	Else
		out = NewArray(from)
		For n = 0 To from - 1
			out(n) = 0#
		Next
	End If
	TypedNew = out
End Function`,
	),
	TypedValue: P(
		['ToNumber'],
		`' A number as an item of a typed array holds it: 300 is 44 in a Uint8Array, 2.7 is 2.
Public Function TypedValue(ByVal kind As String, ByVal value As Variant) As Variant
	Dim n As Double, size As Double
	TypedValue = 0#
	If Left$(kind, 5) = "Float" Then
		TypedValue = Null
		If IsNull(value) Then Exit Function
		If kind = "Float32" Then TypedValue = CDbl(CSng(ToNumber(value))) Else TypedValue = ToNumber(value)
		Exit Function
	End If
	If IsNull(value) Or IsEmpty(value) Then Exit Function
	n = ToNumber(value)
	If kind = "Uint8Clamped" Then
		If n > 255 Then n = 255
		If n > 0 Then TypedValue = Round(n)
		Exit Function
	End If
	size = 2 ^ Val(Mid$(kind, InStr(kind, "t") + 1))
	n = Fix(n)
	n = n - Int(n / size) * size
	If Left$(kind, 1) = "I" And n >= size / 2 Then n = n - size
	TypedValue = n
End Function`,
	),
};
