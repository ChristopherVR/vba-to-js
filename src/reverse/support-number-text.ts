// Text read as a number: `parseInt`, `parseFloat` and `Number`, which stop where the number ends.
// VBA's Val is not that: it reads "12 34" as 1234 and "2d6" as 2000000.
import { P, type SupportProcedure } from './support-procedure';

export const NUMBER_TEXT_PROCEDURES: Readonly<Record<string, SupportProcedure>> = {
	NumberOrNull: P(
		['ToNumber', 'IsNotNumber'],
		`' Number(value) in code that asks whether it is NaN, which Null stands for.
Public Function NumberOrNull(ByVal value As Variant) As Variant
	If IsNotNumber(value) Then NumberOrNull = Null Else NumberOrNull = ToNumber(value)
End Function`,
	),
	CodeOrNull: P(
		[],
		`' text.charCodeAt(at) in code that asks whether it is NaN, as it is outside the text: Null.
Public Function CodeOrNull(ByVal text As String, ByVal at As Double) As Variant
	CodeOrNull = Null
	If Fix(at) >= 0 And Fix(at) < Len(text) Then CodeOrNull = AscW(Mid$(text, Fix(at) + 1, 1)) And &HFFFF&
End Function`,
	),
	LeadingNumber: P(
		[],
		`' parseFloat(value), with Null for NaN: the number that the text starts with.
Public Function LeadingNumber(ByVal value As Variant) As Variant
	Dim text As String, i As Long, c As String, digits As Boolean, point As Boolean, power As Boolean
	LeadingNumber = Null
	If IsNull(value) Or IsEmpty(value) Then Exit Function
	If VarType(value) <> vbString And IsNumeric(value) Then text = Trim$(Str$(value)) Else text = CStr(value)
	Do While Len(text) > 0 And InStr(" " & vbTab & vbCr & vbLf & ChrW$(160), Left$(text, 1)) > 0
		text = Mid$(text, 2)
	Loop
	i = 1
	If Left$(text, 1) = "-" Or Left$(text, 1) = "+" Then i = 2
	Do While i <= Len(text)
		c = Mid$(text, i, 1)
		If c Like "#" Then
			digits = True
		ElseIf c = "." And Not point And Not power Then
			point = True
		ElseIf LCase$(c) = "e" And digits And Not power And (Mid$(text, i + 1, 1) Like "#" Or Mid$(text, i + 1, 2) Like "[+-]#") Then
			power = True
			i = i + 1
		Else
			Exit Do
		End If
		i = i + 1
	Loop
	If digits Then LeadingNumber = Val(Left$(text, i - 1))
End Function`,
	),
	LeadingInteger: P(
		[],
		`' parseInt(value, radix), with Null for NaN: the whole number that the text starts with.
Public Function LeadingInteger(ByVal value As Variant, Optional ByVal radix As Long = 0) As Variant
	Dim text As String, digit As Long, minus As Boolean, digits As Boolean, total As Double
	LeadingInteger = Null
	If IsNull(value) Or IsEmpty(value) Then Exit Function
	If VarType(value) <> vbString And IsNumeric(value) Then text = Trim$(Str$(value)) Else text = UCase$(CStr(value))
	Do While Len(text) > 0 And InStr(" " & vbTab & vbCr & vbLf & ChrW$(160), Left$(text, 1)) > 0
		text = Mid$(text, 2)
	Loop
	minus = Left$(text, 1) = "-"
	If minus Or Left$(text, 1) = "+" Then text = Mid$(text, 2)
	If (radix = 0 Or radix = 16) And Left$(text, 2) = "0X" Then
		text = Mid$(text, 3)
		radix = 16
	End If
	If radix = 0 Then radix = 10
	Do While Len(text) > 0
		digit = InStr("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ", Left$(text, 1)) - 1
		If digit < 0 Or digit >= radix Then Exit Do
		total = total * radix + digit
		digits = True
		text = Mid$(text, 2)
	Loop
	If digits Then LeadingInteger = IIf(minus, -total, total)
End Function`,
	),
	ParseFloat: P(
		['LeadingNumber'],
		`' parseFloat(value), with 0 for text that does not start with a number.
Public Function ParseFloat(ByVal value As Variant) As Double
	Dim found As Variant
	found = LeadingNumber(value)
	If Not IsNull(found) Then ParseFloat = found
End Function`,
	),
	ParseInt: P(
		['LeadingInteger'],
		`' parseInt(value, radix), with 0 for text that does not start with a number.
Public Function ParseInt(ByVal value As Variant, Optional ByVal radix As Long = 0) As Double
	Dim found As Variant
	found = LeadingInteger(value, radix)
	If Not IsNull(found) Then ParseInt = found
End Function`,
	),
};
