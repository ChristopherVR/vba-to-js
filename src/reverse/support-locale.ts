// The support module's texts of numbers and dates as a locale writes them. The marks and names come
// with each call (substitutes/locale-patterns.ts), as `Format` takes them from the machine.
import { P, type SupportProcedure } from './support-procedure';

export const LOCALE_PROCEDURES: Readonly<Record<string, SupportProcedure>> = {
	NumberText: P(
		[],
		`' A number with least to most decimals, rounded half away from zero, and its groups marked. Without
' marks of its own (decimalMark "") it takes those of the system.
Public Function NumberText(ByVal value As Variant, ByVal least As Long, ByVal most As Long, Optional ByVal decimalMark As String = "", Optional ByVal groupMark As String = "", Optional ByVal before As String = "", Optional ByVal after As String = "", Optional ByVal beforeNegative As String = "-", Optional ByVal afterNegative As String = "", Optional ByVal size As Long = 3, Optional ByVal groupsFrom As Long = 4, Optional ByVal whole As Long = 1, Optional ByVal percent As Boolean = False) As String
	Dim n As Variant, digits As String, decimals As String, sample As String, at As Long
	If decimalMark = "" Then
		decimalMark = Mid$(CStr(1.5), 2, 1)
		sample = Format$(1000, "#,##0")
		If Len(sample) = 5 Then groupMark = Mid$(sample, 2, 1) Else size = 0
	End If
	n = Abs(CDec(value))
	If percent Then n = n * 100
	n = Int(n * CDec("1" & String$(most, "0")) + CDec(1) / CDec(2))
	digits = CStr(n)
	If Len(digits) < most + whole Then digits = String$(most + whole - Len(digits), "0") & digits
	decimals = Right$(digits, most)
	digits = Left$(digits, Len(digits) - most)
	Do While Len(decimals) > least And Right$(decimals, 1) = "0"
		decimals = Left$(decimals, Len(decimals) - 1)
	Loop
	If size > 0 And Len(digits) >= groupsFrom Then
		at = Len(digits) - 3
		Do While at > 0
			digits = Left$(digits, at) & groupMark & Mid$(digits, at + 1)
			at = at - size
		Loop
	End If
	If Len(decimals) > 0 Then digits = digits & decimalMark & decimals
	If value < 0 Then NumberText = beforeNegative & digits & afterNegative Else NumberText = before & digits & after
End Function`,
	),
	DateText: P(
		[],
		`' A date in parts, each a field and the text after it: y, yy, M, MM, N (the month's name), d, dd, E
' (the day's name), H, HH, h, hh, m, mm, s, ss, a. The names are those of the months, of the days from
' Sunday, and AM and PM.
Public Function DateText(ByVal value As Date, ByVal names As String, ParamArray parts() As Variant) As String
	Dim name As Variant, i As Long, n As Long, field As String
	name = Split(names, "|")
	For i = 0 To UBound(parts)
		field = parts(i)
		If i Mod 2 = 1 Then
			DateText = DateText & field
		ElseIf field = "N" Then
			DateText = DateText & name(Month(value) - 1)
		ElseIf field = "E" Then
			DateText = DateText & name(11 + Weekday(value, vbSunday))
		ElseIf field = "a" Then
			DateText = DateText & name(IIf(Hour(value) < 12, 19, 20))
		ElseIf Len(field) > 0 Then
			Select Case AscW(field)
				Case 121: n = Year(value)
				Case 77: n = Month(value)
				Case 100: n = Day(value)
				Case 72: n = Hour(value)
				Case 104: n = (Hour(value) + 11) Mod 12 + 1
				Case 109: n = Minute(value)
				Case 115: n = Second(value)
			End Select
			If Len(field) = 2 Then DateText = DateText & Right$("0" & n, 2) Else DateText = DateText & n
		End If
	Next
End Function`,
	),
};
