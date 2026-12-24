// The support module's reading of a regular expression: the pattern as the numbers that
// `PatternRun` runs (support-matcher.ts). Offsets in them count from their own part, so parts can be
// put before others: a count goes before what it repeats, and what stands in a lookbehind, which is
// matched from right to left, before what comes earlier in the text.
import { SET_PROCEDURES } from './support-pattern-sets';
import { P, type SupportProcedure } from './support-procedure';

export const PARSER_PROCEDURES: Readonly<Record<string, SupportProcedure>> = {
	PatternCompile: P(
		['PatternChoices', 'PatternEmit', 'PatternBad'],
		`' Reads a pattern into what PatternFind needs of it.
Public Function PatternCompile(ByVal p As String, ByVal flags As String) As Object
	Dim r As Object, state As Object, code() As Long, sets() As Long, n As Long, i As Long, c As String, inside As Boolean, names As String, total As Long
	Set r = CreateObject("Scripting.Dictionary")
	Set state = CreateObject("Scripting.Dictionary")
	' The groups first: whether \\2 or \\k<name> means one depends on those after it too.
	i = 1
	Do While i <= Len(p)
		c = Mid$(p, i, 1)
		If c = "\\" Then
			i = i + 1
		ElseIf inside Then
			If c = "]" Then inside = False
		ElseIf c = "[" Then
			inside = True
		ElseIf c = "(" Then
			If Mid$(p, i + 1, 2) = "?<" And InStr("=!", Mid$(p & " ", i + 3, 1)) = 0 Then
				total = total + 1
				names = names & "," & Mid$(p, i + 3, InStr(i, p & ">", ">") - i - 3)
				state("named") = True
			ElseIf Mid$(p, i + 1, 1) <> "?" Then
				total = total + 1
				names = names & ","
			End If
		End If
		i = i + 1
	Loop
	state("names") = Split(names, ",")
	state("total") = total
	state("at") = 1
	state("groups") = 0
	state("marks") = 2 * total + 2
	state("unicode") = InStr(flags, "u") > 0 Or InStr(flags, "v") > 0
	state("sets") = InStr(flags, "v") > 0
	state("i") = InStr(flags, "i") > 0
	state("m") = InStr(flags, "m") > 0
	state("s") = InStr(flags, "s") > 0
	ReDim code(0 To 63)
	ReDim sets(0 To 0)
	PatternChoices p, code, n, sets, state, 1
	If state("at") <= Len(p) Then PatternBad p, "Unmatched ')'"
	PatternEmit code, n, 0
	r("code") = code
	r("sets") = sets
	r("marks") = state("marks")
	r("groups") = total
	If state("named") Then r("names") = state("names")
	r("unicode") = state("unicode")
	Set PatternCompile = r
End Function`,
	),
	PatternBad: P(
		[],
		`' Raises the error of a pattern that is none.
Public Sub PatternBad(ByVal p As String, ByVal why As String)
	Err.Raise 5017, , "Invalid regular expression: /" & p & "/: " & why
End Sub`,
	),
	PatternEmit: P(
		[],
		`' Writes numbers at the end of a pattern's program.
Public Sub PatternEmit(ByRef code() As Long, ByRef n As Long, ParamArray items() As Variant)
	Dim i As Long
	If n + UBound(items) + 1 > UBound(code) Then ReDim Preserve code(0 To 2 * (n + UBound(items) + 1))
	For i = 0 To UBound(items)
		code(n) = items(i)
		n = n + 1
	Next
End Sub`,
	),
	PatternInsert: P(
		['PatternEmit'],
		`' Makes room for numbers inside a pattern's program.
Public Sub PatternInsert(ByRef code() As Long, ByRef n As Long, ByVal at As Long, ParamArray items() As Variant)
	Dim i As Long, count As Long
	count = UBound(items) + 1
	If n + count > UBound(code) Then ReDim Preserve code(0 To 2 * (n + count))
	For i = n - 1 To at Step -1
		code(i + count) = code(i)
	Next
	For i = 0 To count - 1
		code(at + i) = items(i)
	Next
	n = n + count
End Sub`,
	),
	PatternChoices: P(
		['PatternTerm', 'PatternInsert', 'PatternEmit'],
		`' Reads a|b|c up to the end of the pattern or of its group; dir is -1 inside a lookbehind.
Public Sub PatternChoices(ByRef p As String, ByRef code() As Long, ByRef n As Long, ByRef sets() As Long, ByVal state As Object, ByVal dir As Long)
	Dim start As Long, last As Long, item As Long, i As Long, k As Long, moved() As Long, c As String
	last = -1
	Do
		start = n
		Do
			c = Mid$(p, state("at"), 1)
			If c = "" Or c = "|" Or c = ")" Then Exit Do
			item = n
			PatternTerm p, code, n, sets, state, dir
			If dir < 0 And item > start And n > item Then
				' From right to left, the later part is matched first.
				ReDim moved(0 To n - item - 1)
				For i = item To n - 1
					moved(i - item) = code(i)
				Next
				For i = item - 1 To start Step -1
					code(i + n - item) = code(i)
				Next
				For i = 0 To n - item - 1
					code(start + i) = moved(i)
				Next
			End If
		Loop
		If c <> "|" Then Exit Do
		state("at") = state("at") + 1
		PatternInsert code, n, start, 3, n + 4 - start
		PatternEmit code, n, 4, last
		last = n - 1
	Loop
	Do While last >= 0
		k = code(last)
		code(last) = n - last + 1
		last = k
	Loop
End Sub`,
	),
	PatternTerm: P(
		[
			'PatternBad',
			'PatternEmit',
			'PatternInsert',
			'PatternGroup',
			'PatternEscape',
			'PatternClass',
			'PatternAddSet',
			'PatternAdd',
			'PatternFold',
			'PatternCount',
			'PatternNumber',
		],
		`' Reads one part of a pattern, with its count.
Public Sub PatternTerm(ByRef p As String, ByRef code() As Long, ByRef n As Long, ByRef sets() As Long, ByVal state As Object, ByVal dir As Long)
	Dim c As String, item As Long, first As Long, at As Long, ch As Long, low As Long, high As Long, greedy As Long, t As Long, fold As Long, list() As Long, size As Long, k As Long
	item = n
	first = state("groups") + 1
	at = state("at")
	c = Mid$(p, at, 1)
	state("at") = at + 1
	fold = Abs(state("i"))
	ch = -2
	Select Case c
		Case "^"
			PatternEmit code, n, 12, Abs(state("m"))
			Exit Sub
		Case "$"
			PatternEmit code, n, 13, Abs(state("m"))
			Exit Sub
		Case "("
			If Not PatternGroup(p, code, n, sets, state, dir) Then Exit Sub
		Case "."
			If Not state("s") Then
				PatternAdd list, size, 10, 10
				PatternAdd list, size, 13, 13
				PatternAdd list, size, 8232, 8233
			End If
			PatternEmit code, n, 2, PatternAddSet(sets, list, size, True, False, False), dir, 0
		Case "["
			PatternEmit code, n, 2, PatternClass(p, sets, state), dir, fold
		Case "\\"
			c = Mid$(p, at + 1, 1)
			If c = "b" Or c = "B" Then
				state("at") = at + 2
				PatternEmit code, n, 14, IIf(c = "B", 1, 0)
				Exit Sub
			End If
			If c = "" Then PatternBad p, "\\ at end of pattern"
			k = 0
			If c Like "[1-9]" Then
				state("at") = at + 1
				k = PatternNumber(p, state)
				If k > state("total") Then
					If state("unicode") Then PatternBad p, "Invalid escape"
					k = 0
				End If
			ElseIf c = "k" And (state("named") Or state("unicode")) Then
				t = InStr(at, p, ">")
				If Mid$(p, at + 2, 1) <> "<" Or t = 0 Then PatternBad p, "Invalid named reference"
				For ch = 1 To state("total")
					If state("names")(ch) = Mid$(p, at + 3, t - at - 3) Then k = ch
				Next
				If k = 0 Then PatternBad p, "Invalid named reference"
				state("at") = t + 1
			End If
			If k > 0 Then
				PatternEmit code, n, 15, k, dir, fold
				ch = -2
			Else
				state("at") = at + 1
				ch = PatternEscape(p, list, size, state, False)
				If ch < 0 Then PatternEmit code, n, 2, PatternAddSet(sets, list, size, False, fold <> 0, state("unicode")), dir, fold
			End If
		Case "*", "+", "?"
			PatternBad p, "Nothing to repeat"
		Case Else
			If c = "{" Or c = "}" Or c = "]" Then
				If state("unicode") Then PatternBad p, "Lone quantifier brackets"
				state("at") = at
				If PatternCount(p, state, low, high) Then PatternBad p, "Nothing to repeat"
				state("at") = at + 1
			End If
			ch = AscW(c) And 65535
			If state("unicode") And (ch And 64512) = 55296 And at < Len(p) Then
				t = AscW(Mid$(p, at + 1, 1)) And 65535
				If (t And 64512) = 56320 Then
					ch = 65536 + (ch - 55296) * 1024 + t - 56320
					state("at") = at + 2
				End If
			End If
	End Select
	If ch >= 0 Then
		If fold <> 0 Then ch = PatternFold(ch, state("unicode"))
		PatternEmit code, n, 1, ch, dir, fold
	End If
	If Not PatternCount(p, state, low, high) Then Exit Sub
	greedy = 1
	If Mid$(p, state("at"), 1) = "?" Then
		greedy = 0
		state("at") = state("at") + 1
	End If
	If high = 0 Then
		n = item
	ElseIf (code(item) = 1 Or code(item) = 2) And n = item + 4 And dir > 0 And greedy <> 0 Then
		PatternInsert code, n, item, 11, low, high
	Else
		t = state("marks")
		state("marks") = t + 2
		PatternInsert code, n, item, 7, t, 8, t, low, high, greedy, n - item + 16, 9, t, t + 1, first, state("groups") + 1
		PatternEmit code, n, 10, t, t + 1, low, item + 2 - n
	End If
End Sub`,
	),
	PatternNumber: P(
		[],
		`' Reads a whole number.
Public Function PatternNumber(ByRef p As String, ByVal state As Object) As Long
	Dim value As Double
	Do While Mid$(p, state("at"), 1) Like "#"
		If value < 1E+300 Then value = value * 10 + Val(Mid$(p, state("at"), 1))
		state("at") = state("at") + 1
	Loop
	If value > 2147483647 Then PatternNumber = 2147483647 Else PatternNumber = value
End Function`,
	),
	PatternCount: P(
		['PatternBad', 'PatternNumber'],
		`' Reads *, +, ?, {2} or {2,5}, if there is one.
Public Function PatternCount(ByRef p As String, ByVal state As Object, ByRef low As Long, ByRef high As Long) As Boolean
	Dim at As Long
	at = state("at")
	low = 0
	high = 2147483647
	PatternCount = True
	Select Case Mid$(p, at, 1)
		Case "*"
		Case "+": low = 1
		Case "?": high = 1
		Case "{"
			PatternCount = False
			state("at") = at + 1
			If Mid$(p, at + 1, 1) Like "#" Then
				low = PatternNumber(p, state)
				high = low
				If Mid$(p, state("at"), 1) = "," Then
					state("at") = state("at") + 1
					high = 2147483647
					If Mid$(p, state("at"), 1) Like "#" Then high = PatternNumber(p, state)
				End If
				PatternCount = Mid$(p, state("at"), 1) = "}"
				If PatternCount And high < low Then PatternBad p, "numbers out of order in {} quantifier"
			End If
			If Not PatternCount Then
				state("at") = at
				Exit Function
			End If
			at = state("at")
		Case Else
			PatternCount = False
			Exit Function
	End Select
	state("at") = at + 1
End Function`,
	),
	PatternGroup: P(
		['PatternBad', 'PatternChoices', 'PatternEmit'],
		`' Reads what follows a (: a group, a lookahead or a lookbehind. Whether a count can follow it.
Public Function PatternGroup(ByRef p As String, ByRef code() As Long, ByRef n As Long, ByRef sets() As Long, ByVal state As Object, ByVal dir As Long) As Boolean
	Dim at As Long, head As String, item As Long, k As Long, t As Long, i As Long, was As Variant, c As String, value As Boolean
	at = state("at")
	item = n
	PatternGroup = True
	was = Array(state("i"), state("m"), state("s"))
	head = Mid$(p, at, 3)
	If head = "?<=" Or head = "?<!" Or Left$(head, 2) = "?=" Or Left$(head, 2) = "?!" Then
		t = IIf(Left$(head, 2) = "?<", 3, 2)
		state("at") = at + t
		PatternEmit code, n, 16, IIf(Mid$(head, t, 1) = "!", 1, 0), 0
		PatternChoices p, code, n, sets, state, IIf(t = 3, -1, 1)
		PatternEmit code, n, 17
		code(item + 2) = n - item
		PatternGroup = t = 2 And Not state("unicode")
	ElseIf Left$(head, 2) = "?<" Or Left$(head, 1) <> "?" Then
		If Left$(head, 1) = "?" Then state("at") = InStr(at, p & ">", ">") + 1
		k = state("groups") + 1
		state("groups") = k
		t = state("marks")
		state("marks") = t + 1
		PatternEmit code, n, 5, t
		PatternChoices p, code, n, sets, state, dir
		PatternEmit code, n, 6, k, t, dir
	Else
		' (?:...) or (?i-m:...)
		value = True
		For i = at + 1 To Len(p) + 1
			c = Mid$(p, i, 1)
			If c = ":" Then Exit For
			If c = "-" And value Then
				value = False
			ElseIf c = "i" Or c = "m" Or c = "s" Then
				state(c) = value
			Else
				PatternBad p, "Invalid group"
			End If
		Next
		state("at") = i + 1
		PatternChoices p, code, n, sets, state, dir
	End If
	If Mid$(p, state("at"), 1) <> ")" Then PatternBad p, "Unterminated group"
	state("at") = state("at") + 1
	state("i") = was(0)
	state("m") = was(1)
	state("s") = was(2)
End Function`,
	),
	...SET_PROCEDURES,
};
