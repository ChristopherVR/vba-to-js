// The support module's regular expression procedures: what TypeScript's string methods do with one,
// on VBScript.RegExp.
import { P, type SupportProcedure } from './support-procedure';

export const REGEXP_PROCEDURES: Readonly<Record<string, SupportProcedure>> = {
	NewRegExp: P(
		['RegExpPattern'],
		`' A regular expression (/pattern/flags), as a VBScript.RegExp.
Public Function NewRegExp(ByVal pattern As String, Optional ByVal flags As String = "") As Object
	Dim r As Object
	Set r = CreateObject("VBScript.RegExp")
	r.Pattern = RegExpPattern(pattern)
	r.Global = InStr(flags, "g") > 0
	r.IgnoreCase = InStr(flags, "i") > 0
	r.Multiline = InStr(flags, "m") > 0
	Set NewRegExp = r
End Function`,
	),
	RegExpOf: P(
		['NewRegExp', 'RegExpEscape'],
		`' What a value stands for where a text or a regular expression can be: a text is a pattern for
' match and search, and only itself for replace and split.
Public Function RegExpOf(ByVal value As Variant, ByVal flags As String, ByVal isPattern As Boolean) As Object
	If IsObject(value) Then
		Set RegExpOf = value
	ElseIf isPattern Then
		Set RegExpOf = NewRegExp(CStr(value), flags)
	Else
		Set RegExpOf = NewRegExp(RegExpEscape(CStr(value)), flags)
	End If
End Function`,
	),
	RegExpPattern: P(
		[],
		`' A pattern for VBScript.RegExp, whose . takes the end of a line and whose \\s misses some spaces.
Public Function RegExpPattern(ByVal pattern As String) As String
	Const SPACES = "\\s\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff"
	Dim i As Long, c As String, inside As Boolean
	For i = 1 To Len(pattern)
		c = Mid$(pattern, i, 1)
		If c = "\\" Then
			i = i + 1
			c = c & Mid$(pattern, i, 1)
			If c = "\\s" Then c = IIf(inside, SPACES, "[" & SPACES & "]")
			If c = "\\S" And Not inside Then c = "[^" & SPACES & "]"
		ElseIf c = "[" Then
			inside = True
		ElseIf c = "]" Then
			inside = False
		ElseIf c = "." And Not inside Then
			c = "[^\\r\\n\\u2029\\u2028]"
		End If
		RegExpPattern = RegExpPattern & c
	Next
End Function`,
	),
	RegExpTemplate: P(
		[],
		`' A replacement text for VBScript.RegExp, which has $_ and $+ besides what TypeScript has.
Public Function RegExpTemplate(ByVal template As String) As String
	Dim i As Long
	i = InStr(template, "$")
	Do While i > 0
		If InStr("_+", Mid$(template & " ", i + 1, 1)) > 0 Then template = Left$(template, i) & Mid$(template, i)
		i = InStr(i + 2, template, "$")
	Loop
	RegExpTemplate = template
End Function`,
	),
	RegExpSource: P(
		[],
		`' r.source: the pattern without what RegExpPattern put in.
Public Function RegExpSource(ByVal r As Object) As String
	Const SPACES = "\\s\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff"
	RegExpSource = Replace(r.Pattern, "[^\\r\\n\\u2029\\u2028]", ".")
	RegExpSource = Replace(RegExpSource, "[^" & SPACES & "]", "\\S")
	RegExpSource = Replace(RegExpSource, "[" & SPACES & "]", "\\s")
	RegExpSource = Replace(RegExpSource, SPACES, "\\s")
	If RegExpSource = "" Then RegExpSource = "(?:)"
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
	StrReplaceAny: P(
		['StrReplaceWith', 'RegExpTemplate'],
		`' s.replace(r, by), where by is a text or a function.
Public Function StrReplaceAny(ByVal str As String, ByVal r As Object, ByVal by As Variant) As String
	If IsObject(by) Then StrReplaceAny = StrReplaceWith(str, r, by, -1) Else StrReplaceAny = r.Replace(str, RegExpTemplate(by))
End Function`,
	),
	StrReplaceWith: P(
		[],
		`' s.replace(r, f): each match replaced by what the function gives for its first count arguments
' (all of them for -1): the text matched, its groups, its position and the whole text.
Public Function StrReplaceWith(ByVal str As String, ByVal r As Object, ByVal f As Object, ByVal count As Long) As String
	Dim found As Object, one As Object, args(0 To 5) As Variant, given() As Variant, at As Long, i As Long, out As String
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
			Case -1
				ReDim given(0 To i + 1)
				given(0) = one.Value
				given(i) = one.FirstIndex
				given(i + 1) = str
				For i = 1 To one.SubMatches.Count
					given(i) = one.SubMatches(i - 1)
				Next
				out = out & f.ApplyAll(given)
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
