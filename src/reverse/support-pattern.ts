// The support module's regular expressions with TypeScript's own rules (support-matcher.ts runs
// them): an object with source, flags and lastIndex, and what `exec`, `test` and the string methods
// do with one. A match is a Dictionary: 0 for the text, a number for each group, and "index", "input",
// "length" and "groups"; `MatchItems` gives the array it is in TypeScript.
import { MATCH_PROCEDURES } from './support-match';
import { P, type SupportProcedure } from './support-procedure';

export const PATTERN_PROCEDURES: Readonly<Record<string, SupportProcedure>> = {
	...MATCH_PROCEDURES,
	PatternOf: P(
		['NewPattern', 'RegExpEscape'],
		`' What a value stands for where a text or a regular expression can be: a text is a pattern for
' match and search, and only itself for replace and split.
Public Function PatternOf(ByVal value As Variant, ByVal flags As String, ByVal isPattern As Boolean) As Object
	If IsObject(value) Then
		Set PatternOf = value
	ElseIf isPattern Then
		Set PatternOf = NewPattern(CStr(value), flags)
	Else
		Set PatternOf = NewPattern(RegExpEscape(CStr(value)), flags)
	End If
End Function`,
	),
	NewPattern: P(
		['PatternCompile'],
		`' A regular expression (/pattern/flags) with TypeScript's rules, for what VBScript.RegExp has no form of.
Public Function NewPattern(ByVal pattern As String, Optional ByVal flags As String = "") As Object
	Static known As Object
	Dim r As Object, key As Variant, name As String, i As Long, c As String, source As String, inside As Boolean
	For i = 1 To Len(flags)
		If InStr("dgimsuvy", Mid$(flags, i, 1)) = 0 Or InStr(i + 1, flags, Mid$(flags, i, 1)) > 0 Then Err.Raise 5, , "Invalid flags '" & flags & "' of a regular expression"
	Next
	If known Is Nothing Then Set known = CreateObject("Scripting.Dictionary")
	name = flags & "/" & pattern
	If Not known.Exists(name) Then
		If known.Count > 200 Then known.RemoveAll
		known.Add name, PatternCompile(pattern, flags)
	End If
	Set r = CreateObject("Scripting.Dictionary")
	For Each key In known(name).Keys
		r(key) = known(name)(key)
	Next
	' The source has a \\ before each / that would end it.
	For i = 1 To Len(pattern)
		c = Mid$(pattern, i, 1)
		If c = "\\" Then
			i = i + 1
			c = c & Mid$(pattern, i, 1)
		ElseIf c = "[" Then
			inside = True
		ElseIf c = "]" Then
			inside = False
		ElseIf c = "/" And Not inside Then
			c = "\\/"
		ElseIf c = vbLf Then
			c = "\\n"
		End If
		source = source & c
	Next
	If source = "" Then source = "(?:)"
	r("source") = source
	For i = 1 To 8
		If InStr(flags, Mid$("dgimsuvy", i, 1)) > 0 Then r("flags") = r("flags") & Mid$("dgimsuvy", i, 1)
	Next
	r("flags") = CStr(r("flags"))
	r("lastIndex") = 0
	Set NewPattern = r
End Function`,
	),
	PatternNext: P(
		['PatternFind'],
		`' The next match of a pattern: from lastIndex, which moves on, with the g or the y flag.
Public Function PatternNext(ByVal r As Object, ByRef str As String, ByRef marks() As Long) As Boolean
	Dim start As Double, moves As Boolean
	moves = InStr(r("flags"), "g") > 0 Or InStr(r("flags"), "y") > 0
	If moves Then start = Fix(r("lastIndex"))
	If start < 0 Then start = 0
	If start <= Len(str) Then PatternNext = PatternFind(r, str, start, InStr(r("flags"), "y") > 0, marks)
	If moves Then
		If PatternNext Then r("lastIndex") = marks(1) Else r("lastIndex") = 0
	End If
End Function`,
	),
	PatternMatch: P(
		['NewMatch', 'PatternPart'],
		`' The match that marks describe.
Public Function PatternMatch(ByVal r As Object, ByRef str As String, ByRef marks As Variant) As Object
	Dim parts() As Variant, places() As Variant, i As Long, m As Object, groups As Object
	ReDim parts(0 To r("groups"))
	ReDim places(0 To r("groups"))
	For i = 0 To UBound(parts)
		parts(i) = PatternPart(str, marks, i)
		If marks(2 * i) >= 0 Then places(i) = Array(marks(2 * i), marks(2 * i + 1))
	Next
	Set m = NewMatch(parts, marks(0), str)
	If r.Exists("names") Then
		Set groups = CreateObject("Scripting.Dictionary")
		For i = 1 To UBound(parts)
			' (One name can stand in several alternatives.)
			If r("names")(i) <> "" Then
				If marks(2 * i) >= 0 Or Not groups.Exists(r("names")(i)) Then groups(r("names")(i)) = parts(i)
			End If
		Next
		Set m("groups") = groups
	End If
	If InStr(r("flags"), "d") > 0 Then m("indices") = places
	Set PatternMatch = m
End Function`,
	),
	PatternPart: P(
		[],
		`' The text of a group, Empty for one without a part in the match.
Public Function PatternPart(ByRef str As String, ByRef marks As Variant, ByVal i As Long) As Variant
	If marks(2 * i) >= 0 Then PatternPart = Mid$(str, marks(2 * i) + 1, marks(2 * i + 1) - marks(2 * i))
End Function`,
	),
	PatternExec: P(
		['PatternNext', 'PatternMatch'],
		`' r.exec(s): the next match, or Null.
Public Function PatternExec(ByVal r As Object, ByVal str As String) As Variant
	Dim marks() As Long
	If PatternNext(r, str, marks) Then Set PatternExec = PatternMatch(r, str, marks) Else PatternExec = Null
End Function`,
	),
	PatternTest: P(
		['PatternNext'],
		`' r.test(s): whether there is a next match.
Public Function PatternTest(ByVal r As Object, ByVal str As String) As Boolean
	Dim marks() As Long
	PatternTest = PatternNext(r, str, marks)
End Function`,
	),
	PatternAll: P(
		['PatternFind', 'PatternNext'],
		`' The marks of every match of a global pattern from a position on, or of the next one of another.
Public Function PatternAll(ByVal r As Object, ByRef str As String, ByVal start As Double) As Variant
	Dim marks() As Long, all() As Variant, n As Long, fixed As Boolean
	PatternAll = Array()
	If InStr(r("flags"), "g") = 0 Then
		If PatternNext(r, str, marks) Then PatternAll = Array(marks)
		Exit Function
	End If
	fixed = InStr(r("flags"), "y") > 0
	Do While start <= Len(str)
		If Not PatternFind(r, str, start, fixed, marks) Then Exit Do
		If n = 0 Then
			ReDim all(0 To 15)
		ElseIf n > UBound(all) Then
			ReDim Preserve all(0 To 2 * n)
		End If
		all(n) = marks
		n = n + 1
		start = marks(1)
		If marks(1) = marks(0) Then
			start = start + 1
			If r("unicode") And start < Len(str) Then
				If (AscW(Mid$(str, start, 1)) And 64512) = 55296 And (AscW(Mid$(str, start + 1, 1)) And 64512) = 56320 Then start = start + 1
			End If
		End If
	Loop
	If n > 0 Then
		ReDim Preserve all(0 To n - 1)
		PatternAll = all
	End If
End Function`,
	),
	PatternMatchText: P(
		['PatternExec', 'PatternAll', 'PatternPart'],
		`' s.match(r): the text of every match of a global pattern, else the next match; Null for none.
Public Function PatternMatchText(ByVal str As String, ByVal r As Object) As Variant
	Dim all As Variant, i As Long
	If InStr(r("flags"), "g") = 0 Then
		all = Array(PatternExec(r, str))
		If IsObject(all(0)) Then Set PatternMatchText = all(0) Else PatternMatchText = Null
		Exit Function
	End If
	r("lastIndex") = 0
	all = PatternAll(r, str, 0)
	For i = 0 To UBound(all)
		all(i) = PatternPart(str, all(i), 0)
	Next
	If UBound(all) < 0 Then PatternMatchText = Null Else PatternMatchText = all
End Function`,
	),
	PatternMatchAll: P(
		['PatternAll', 'PatternMatch'],
		`' s.matchAll(r): an array of the matches.
Public Function PatternMatchAll(ByVal str As String, ByVal r As Object) As Variant
	Dim all As Variant, i As Long
	If InStr(r("flags"), "g") = 0 Then Err.Raise 13, , "matchAll needs a regular expression with the g flag"
	all = PatternAll(r, str, r("lastIndex"))
	For i = 0 To UBound(all)
		Set all(i) = PatternMatch(r, str, all(i))
	Next
	PatternMatchAll = all
End Function`,
	),
	PatternSearch: P(
		['PatternFind'],
		`' s.search(r): where the first match starts, or -1.
Public Function PatternSearch(ByVal str As String, ByVal r As Object) As Long
	Dim marks() As Long
	PatternSearch = -1
	If PatternFind(r, str, 0, InStr(r("flags"), "y") > 0, marks) Then PatternSearch = marks(0)
End Function`,
	),
	PatternReplace: P(
		['PatternAll', 'PatternPart'],
		`' s.replace(r, text): $1, $<name>, $& and the like in the text stand for parts of the match.
Public Function PatternReplace(ByVal str As String, ByVal r As Object, ByVal template As String) As String
	Dim marks As Variant, at As Long, out As String, i As Long, j As Long, n As Long, c As String, k As Long
	If InStr(r("flags"), "g") > 0 Then r("lastIndex") = 0
	For Each marks In PatternAll(r, str, 0)
		out = out & Mid$(str, at + 1, marks(0) - at)
		at = marks(1)
		i = 1
		Do
			j = InStr(i, template, "$")
			If j = 0 Then Exit Do
			out = out & Mid$(template, i, j - i)
			c = Mid$(template, j + 1, 1)
			i = j + 2
			Select Case c
				Case "$": out = out & "$"
				Case "&": out = out & PatternPart(str, marks, 0)
				Case Chr$(96): out = out & Left$(str, marks(0))
				Case "'": out = out & Mid$(str, marks(1) + 1)
				Case "0" To "9"
					n = Val(c)
					If Mid$(template, j + 2, 1) Like "#" Then
						If n * 10 + Val(Mid$(template, j + 2, 1)) >= 1 And n * 10 + Val(Mid$(template, j + 2, 1)) <= r("groups") Then
							n = n * 10 + Val(Mid$(template, j + 2, 1))
							i = i + 1
						End If
					End If
					If n >= 1 And n <= r("groups") Then
						out = out & PatternPart(str, marks, n)
					Else
						out = out & "$"
						i = j + 1
					End If
				Case Else
					n = 0
					If c = "<" And r.Exists("names") Then n = InStr(j, template, ">")
					If n > 0 Then
						For k = 1 To r("groups")
							If r("names")(k) = Mid$(template, j + 2, n - j - 2) Then out = out & PatternPart(str, marks, k)
						Next
						i = n + 1
					Else
						out = out & "$"
						i = j + 1
					End If
			End Select
		Loop
		out = out & Mid$(template, i)
	Next
	PatternReplace = out & Mid$(str, at + 1)
End Function`,
	),
	PatternReplaceAny: P(
		['PatternReplaceWith', 'PatternReplace'],
		`' s.replace(r, by), where by is a text or a function.
Public Function PatternReplaceAny(ByVal str As String, ByVal r As Object, ByVal by As Variant) As String
	If IsObject(by) Then PatternReplaceAny = PatternReplaceWith(str, r, by, -1) Else PatternReplaceAny = PatternReplace(str, r, by)
End Function`,
	),
	PatternReplaceWith: P(
		['PatternAll', 'PatternMatch', 'ToText'],
		`' s.replace(r, f): each match replaced by what the function gives for its first count arguments
' (all of them for -1): the text matched, its groups, its position, the whole text and the named groups.
Public Function PatternReplaceWith(ByVal str As String, ByVal r As Object, ByVal f As Object, ByVal count As Long) As String
	Dim marks As Variant, args() As Variant, at As Long, i As Long, out As String, m As Object, given As Variant
	If InStr(r("flags"), "g") > 0 Then r("lastIndex") = 0
	For Each marks In PatternAll(r, str, 0)
		Set m = PatternMatch(r, str, marks)
		ReDim args(0 To r("groups") + 9)
		For i = 0 To r("groups")
			args(i) = m(i)
		Next
		args(i) = marks(0)
		args(i + 1) = str
		If m.Exists("groups") Then Set args(i + 2) = m("groups")
		Select Case count
			Case -1
				If m.Exists("groups") Then i = i + 1
				ReDim Preserve args(0 To i + 1)
				given = f.ApplyAll(args)
			Case 0: given = f.Apply()
			Case 1: given = f.Apply(args(0))
			Case 2: given = f.Apply(args(0), args(1))
			Case 3: given = f.Apply(args(0), args(1), args(2))
			Case 4: given = f.Apply(args(0), args(1), args(2), args(3))
			Case 5: given = f.Apply(args(0), args(1), args(2), args(3), args(4))
			Case Else: given = f.Apply(args(0), args(1), args(2), args(3), args(4), args(5))
		End Select
		out = out & Mid$(str, at + 1, marks(0) - at) & ToText(given)
		at = marks(1)
	Next
	PatternReplaceWith = out & Mid$(str, at + 1)
End Function`,
	),
	PatternSplit: P(
		['PatternFind', 'PatternPart', 'ArrayPush'],
		`' s.split(r, limit): the parts between the matches, with what the groups matched.
Public Function PatternSplit(ByVal str As String, ByVal r As Object, Optional ByVal limit As Double = 4294967295#) As Variant
	Dim marks() As Long, parts As Variant, at As Long, start As Long, i As Long
	parts = Array()
	If Len(str) = 0 Then
		If Not PatternFind(r, str, 0, True, marks) Then parts = Array("")
	Else
		Do While start < Len(str)
			If Not PatternFind(r, str, start, False, marks) Then Exit Do
			If marks(0) >= Len(str) Then Exit Do
			If marks(1) = at Then
				start = start + 1
				If r("unicode") Then
					If (AscW(Mid$(str, start, 1)) And 64512) = 55296 And (AscW(Mid$(str & " ", start + 1, 1)) And 64512) = 56320 Then start = start + 1
				End If
			Else
				ArrayPush parts, Mid$(str, at + 1, marks(0) - at)
				For i = 1 To r("groups")
					ArrayPush parts, PatternPart(str, marks, i)
				Next
				at = marks(1)
				start = at
			End If
		Loop
		ArrayPush parts, Mid$(str, at + 1)
	End If
	If UBound(parts) >= limit Then
		If limit < 1 Then
			parts = Array()
		Else
			ReDim Preserve parts(0 To limit - 1)
		End If
	End If
	PatternSplit = parts
End Function`,
	),
	IsPattern: P(
		[],
		`' Whether a value is a regular expression.
Public Function IsPattern(ByVal value As Variant) As Boolean
	If TypeName(value) = "Dictionary" Then IsPattern = value.Exists("source") And value.Exists("lastIndex") And value.Exists("code")
End Function`,
	),
	PatternText: P(
		[],
		`' A regular expression as text: /source/flags.
Public Function PatternText(ByVal r As Object) As String
	PatternText = "/" & r("source") & "/" & r("flags")
End Function`,
	),
};
