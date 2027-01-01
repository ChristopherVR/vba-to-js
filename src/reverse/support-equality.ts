// `a == b` of values that may be of different kinds.
import { P, type SupportProcedure } from './support-procedure';

export const EQUALITY_PROCEDURES: Readonly<Record<string, SupportProcedure>> = {
	LooselyEqual: P(
		['IsNullValue', 'IsNumeralValue', 'ToNumber', 'ToText'],
		`' a == b of two values of any kind: "5" equals 5, and "" and False equal 0. Null equals undefined only.
Public Function LooselyEqual(ByVal a As Variant, ByVal b As Variant) As Boolean
	Dim isValueA As Boolean, isValueB As Boolean
	If IsNullValue(a) Or IsEmpty(a) Or IsNullValue(b) Or IsEmpty(b) Then
		LooselyEqual = (IsNullValue(a) Or IsEmpty(a)) And (IsNullValue(b) Or IsEmpty(b))
		Exit Function
	End If
	isValueA = Not (IsObject(a) Or IsArray(a))
	isValueB = Not (IsObject(b) Or IsArray(b))
	If isValueA And isValueB Then
		If VarType(a) = vbString And VarType(b) = vbString Then
			LooselyEqual = (a = b)
		ElseIf IsNumeralValue(a) And IsNumeralValue(b) Then
			LooselyEqual = (ToNumber(a) = ToNumber(b))
		End If
	ElseIf isValueA Then
		LooselyEqual = LooselyEqual(a, ToText(b))
	ElseIf isValueB Then
		LooselyEqual = LooselyEqual(ToText(a), b)
	ElseIf IsObject(a) And IsObject(b) Then
		LooselyEqual = a Is b
	End If
End Function`,
	),
	IsNumeralValue: P(
		['IsNumberText'],
		`' Whether a plain value equals a number: text may, if it is empty or reads as one.
Private Function IsNumeralValue(ByVal value As Variant) As Boolean
	IsNumeralValue = True
	If VarType(value) = vbString Then IsNumeralValue = Trim$(value) = "" Or IsNumberText(Trim$(value))
End Function`,
	),
};
