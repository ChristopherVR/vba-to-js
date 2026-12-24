// The support module's regular expression procedures: what TypeScript's string methods do with one,
// on VBScript.RegExp.
import { P, type SupportProcedure } from './support-procedure';

export const REGEXP_PROCEDURES: Readonly<Record<string, SupportProcedure>> = {
	NewRegExp: P(
		[],
		`' A regular expression (/pattern/flags), as a VBScript.RegExp.
Public Function NewRegExp(ByVal pattern As String, Optional ByVal flags As String = "") As Object
	Dim r As Object
	Set r = CreateObject("VBScript.RegExp")
	r.Pattern = pattern
	r.Global = InStr(flags, "g") > 0
	r.IgnoreCase = InStr(flags, "i") > 0
	r.Multiline = InStr(flags, "m") > 0
	Set NewRegExp = r
End Function`,
	),
	RegExpEscape: P(
		[],
		`' Text as a pattern that matches just that text.
Public Function RegExpEscape(ByVal text As String) As String
	Dim i As Long, c As String
	For i = 1 To Len(text)
		c = Mid$(text, i, 1)
		If InStr("\\^$.|?*+()[]{}/-", c) > 0 Then RegExpEscape = RegExpEscape & "\\"
		RegExpEscape = RegExpEscape & c
	Next
End Function`,
	),
	MatchParts: P(
		[],
		`' One match as an array: the text matched, then what each group matched (Empty for none).
Public Function MatchParts(ByVal found As Object) As Variant
	Dim parts() As Variant, i As Long
	ReDim parts(0 To found.SubMatches.Count)
	parts(0) = found.Value
	For i = 1 To found.SubMatches.Count
		parts(i) = found.SubMatches(i - 1)
	Next
	MatchParts = parts
End Function`,
	),
	RegExpExec: P(
		['MatchParts'],
		`' r.exec(s): the first match and its groups, or Null.
Public Function RegExpExec(ByVal r As Object, ByVal str As String) As Variant
	Dim found As Object
	Set found = r.Execute(str)
	If found.Count = 0 Then RegExpExec = Null Else RegExpExec = MatchParts(found(0))
End Function`,
	),
	StrMatch: P(
		['RegExpExec'],
		`' s.match(r): every match of a global expression, else the first and its groups; Null for none.
Public Function StrMatch(ByVal str As String, ByVal r As Object) As Variant
	Dim found As Object, all() As Variant, i As Long
	If Not r.Global Then
		StrMatch = RegExpExec(r, str)
		Exit Function
	End If
	Set found = r.Execute(str)
	If found.Count = 0 Then
		StrMatch = Null
		Exit Function
	End If
	ReDim all(0 To found.Count - 1)
	For i = 0 To found.Count - 1
		all(i) = found(i).Value
	Next
	StrMatch = all
End Function`,
	),
	StrMatchAll: P(
		['MatchParts'],
		`' s.matchAll(r): an array with the parts of each match.
Public Function StrMatchAll(ByVal str As String, ByVal r As Object) As Variant
	Dim found As Object, all() As Variant, i As Long
	Set found = r.Execute(str)
	If found.Count = 0 Then
		StrMatchAll = Array()
		Exit Function
	End If
	ReDim all(0 To found.Count - 1)
	For i = 0 To found.Count - 1
		all(i) = MatchParts(found(i))
	Next
	StrMatchAll = all
End Function`,
	),
	StrSearch: P(
		[],
		`' s.search(r): where the first match starts, or -1.
Public Function StrSearch(ByVal str As String, ByVal r As Object) As Long
	Dim found As Object
	Set found = r.Execute(str)
	If found.Count = 0 Then StrSearch = -1 Else StrSearch = found(0).FirstIndex
End Function`,
	),
	StrReplaceWith: P(
		[],
		`' s.replace(r, f): each match replaced by what the function gives for its first count arguments:
' the text matched, its groups, its position and the whole text.
Public Function StrReplaceWith(ByVal str As String, ByVal r As Object, ByVal f As Object, ByVal count As Long) As String
	Dim found As Object, one As Object, args(0 To 5) As Variant, at As Long, i As Long, out As String
	at = 1
	Set found = r.Execute(str)
	For Each one In found
		Erase args
		args(0) = one.Value
		For i = 1 To one.SubMatches.Count
			If i <= 5 Then args(i) = one.SubMatches(i - 1)
		Next
		If i <= 5 Then args(i) = one.FirstIndex
		If i + 1 <= 5 Then args(i + 1) = str
		out = out & Mid$(str, at, one.FirstIndex + 1 - at)
		Select Case count
			Case 0: out = out & f.Apply()
			Case 1: out = out & f.Apply(args(0))
			Case 2: out = out & f.Apply(args(0), args(1))
			Case 3: out = out & f.Apply(args(0), args(1), args(2))
			Case 4: out = out & f.Apply(args(0), args(1), args(2), args(3))
			Case 5: out = out & f.Apply(args(0), args(1), args(2), args(3), args(4))
			Case Else: out = out & f.Apply(args(0), args(1), args(2), args(3), args(4), args(5))
		End Select
		at = one.FirstIndex + one.Length + 1
	Next
	StrReplaceWith = out & Mid$(str, at)
End Function`,
	),
	StrSplitBy: P(
		['ArrayPush', 'NewRegExp'],
		`' s.split(r): the parts between the matches, with what the groups matched.
Public Function StrSplitBy(ByVal str As String, ByVal r As Object) As Variant
	Dim every As Object, one As Object, parts As Variant, at As Long, i As Long
	Set every = NewRegExp(r.Pattern, "g" & IIf(r.IgnoreCase, "i", "") & IIf(r.Multiline, "m", ""))
	parts = Array()
	For Each one In every.Execute(str)
		If one.Length > 0 Or (one.FirstIndex > at And one.FirstIndex < Len(str)) Then
			ArrayPush parts, Mid$(str, at + 1, one.FirstIndex - at)
			For i = 0 To one.SubMatches.Count - 1
				ArrayPush parts, one.SubMatches(i)
			Next
			at = one.FirstIndex + one.Length
		End If
	Next
	If Len(str) > 0 Or every.Execute(str).Count = 0 Then ArrayPush parts, Mid$(str, at + 1)
	StrSplitBy = parts
End Function`,
	),
};
