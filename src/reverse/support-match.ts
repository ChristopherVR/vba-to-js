// A match of a regular expression with its position, as the support module holds it: a Dictionary
// with 0 for the text, a number for each group, and "index", "input", "length" and "groups".
import { P, type SupportProcedure } from './support-procedure';

export const MATCH_PROCEDURES: Readonly<Record<string, SupportProcedure>> = {
	NewMatch: P(
		[],
		`' A match: its text and groups by number, and where it is.
Public Function NewMatch(ByVal parts As Variant, ByVal index As Long, ByVal str As String) As Object
	Dim m As Object, i As Long
	Set m = CreateObject("Scripting.Dictionary")
	For i = 0 To UBound(parts)
		m(i) = parts(i)
	Next
	m("length") = UBound(parts) + 1
	m("index") = index
	m("input") = str
	Set NewMatch = m
End Function`,
	),
	IsMatch: P(
		[],
		`' Whether a value is a match of a regular expression.
Public Function IsMatch(ByVal value As Variant) As Boolean
	If TypeName(value) = "Dictionary" Then IsMatch = value.Exists("input") And value.Exists("index") And value.Exists("length") And value.Exists(0)
End Function`,
	),
	MatchItems: P(
		['IsMatch'],
		`' The text of a match and its groups as an array.
Public Function MatchItems(ByVal m As Variant) As Variant
	Dim out() As Variant, i As Long
	If Not IsMatch(m) Then
		MatchItems = m
		Exit Function
	End If
	ReDim out(0 To m("length") - 1)
	For i = 0 To UBound(out)
		out(i) = m(i)
	Next
	MatchItems = out
End Function`,
	),
	MatchLength: P(
		[],
		`' The number of items of what s.match(r) gave: a match, or all of them.
Public Function MatchLength(ByVal m As Variant) As Long
	If IsArray(m) Then MatchLength = UBound(m) + 1 Else MatchLength = m("length")
End Function`,
	),
	RegExpMatch: P(
		['NewMatch', 'MatchParts'],
		`' r.exec(s) with its position: the first match, or Null.
Public Function RegExpMatch(ByVal r As Object, ByVal str As String) As Variant
	Dim found As Object
	Set found = r.Execute(str)
	If found.Count = 0 Then RegExpMatch = Null Else Set RegExpMatch = NewMatch(MatchParts(found(0)), found(0).FirstIndex, str)
End Function`,
	),
	StrMatchPlace: P(
		['RegExpMatch', 'StrMatch'],
		`' s.match(r): every match of a global expression, else the first with its position; Null for none.
Public Function StrMatchPlace(ByVal str As String, ByVal r As Object) As Variant
	Dim m As Variant
	If r.Global Then
		StrMatchPlace = StrMatch(str, r)
	Else
		m = Array(RegExpMatch(r, str))
		If IsObject(m(0)) Then Set StrMatchPlace = m(0) Else StrMatchPlace = Null
	End If
End Function`,
	),
	StrMatchPlaces: P(
		['NewMatch', 'MatchParts'],
		`' s.matchAll(r): an array of the matches with their positions.
Public Function StrMatchPlaces(ByVal str As String, ByVal r As Object) As Variant
	Dim found As Object, all() As Variant, i As Long
	Set found = r.Execute(str)
	If found.Count = 0 Then
		StrMatchPlaces = Array()
		Exit Function
	End If
	ReDim all(0 To found.Count - 1)
	For i = 0 To found.Count - 1
		Set all(i) = NewMatch(MatchParts(found(i)), found(i).FirstIndex, str)
	Next
	StrMatchPlaces = all
End Function`,
	),
};
