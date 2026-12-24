// The support module's reading of characters in a regular expression: escapes, classes such as
// [a-z\d] and Unicode properties, as ranges of characters.
import { P, type SupportProcedure } from './support-procedure';

export const SET_PROCEDURES: Readonly<Record<string, SupportProcedure>> = {
	PatternAdd: P(
		[],
		`' Adds a range of characters to a list of size numbers.
Public Sub PatternAdd(ByRef list() As Long, ByRef size As Long, ByVal low As Long, ByVal high As Long)
	If size = 0 Then
		ReDim list(0 To 31)
	ElseIf size + 1 > UBound(list) Then
		ReDim Preserve list(0 To 2 * size + 1)
	End If
	list(size) = low
	list(size + 1) = high
	size = size + 2
End Sub`,
	),
	PatternAddAll: P(
		['PatternAdd'],
		`' Adds ranges that stand in order, or all characters outside them.
Public Sub PatternAddAll(ByRef list() As Long, ByRef size As Long, ByVal ranges As Variant, ByVal outside As Boolean)
	Dim i As Long, low As Long
	For i = 0 To UBound(ranges) - 1 Step 2
		If Not outside Then
			PatternAdd list, size, ranges(i), ranges(i + 1)
		ElseIf ranges(i) > low Then
			PatternAdd list, size, low, ranges(i) - 1
		End If
		low = ranges(i + 1) + 1
	Next
	If outside And low <= 1114111 Then PatternAdd list, size, low, 1114111
End Sub`,
	),
	PatternAddSet: P(
		['PatternAdd', 'PatternFold'],
		`' Puts a list of ranges in order, behind the sets of a pattern; gives where it starts.
Public Function PatternAddSet(ByRef sets() As Long, ByRef list() As Long, ByVal size As Long, ByVal outside As Boolean, ByVal fold As Boolean, ByVal unicode As Boolean) As Long
	Dim i As Long, j As Long, c As Long, low As Long, high As Long, n As Long, all As Long
	all = size
	If fold Then
		' What a character of the set is without its case is in the set as well.
		For i = 0 To all - 2 Step 2
			If list(i + 1) - list(i) <= 512 Then
				For c = list(i) To list(i + 1)
					j = PatternFold(c, unicode)
					If j <> c Then PatternAdd list, size, j, j
				Next
			End If
		Next
	End If
	For i = 2 To size - 2 Step 2
		low = list(i)
		high = list(i + 1)
		For j = i - 2 To 0 Step -2
			If list(j) <= low Then Exit For
			list(j + 2) = list(j)
			list(j + 3) = list(j + 1)
		Next
		list(j + 2) = low
		list(j + 3) = high
	Next
	n = UBound(sets) + 1
	PatternAddSet = n
	ReDim Preserve sets(0 To n + 1 + size)
	sets(n + 1) = Abs(outside)
	For i = 0 To size - 2 Step 2
		j = n + 2 * sets(n)
		If sets(n) > 0 Then
			If list(i) <= sets(j + 1) + 1 Then
				If list(i + 1) > sets(j + 1) Then sets(j + 1) = list(i + 1)
				j = -1
			End If
		End If
		If j >= 0 Then
			sets(j + 2) = list(i)
			sets(j + 3) = list(i + 1)
			sets(n) = sets(n) + 1
		End If
	Next
	ReDim Preserve sets(0 To n + 1 + 2 * sets(n))
End Function`,
	),
	PatternClass: P(
		['PatternBad', 'PatternEscape', 'PatternAdd', 'PatternAddSet'],
		`' Reads a class after its [; gives where its set starts.
Public Function PatternClass(ByRef p As String, ByRef sets() As Long, ByVal state As Object) As Long
	Dim list() As Long, size As Long, outside As Boolean, ends(0 To 1) As Long, k As Long, c As String, t As Long
	If Mid$(p, state("at"), 1) = "^" Then
		outside = True
		state("at") = state("at") + 1
	End If
	Do Until Mid$(p, state("at"), 1) = "]"
		For k = 0 To 1
			c = Mid$(p, state("at"), 1)
			If c = "" Then PatternBad p, "Unterminated character class"
			If state("sets") Then
				If c = "[" Or Mid$(p, state("at"), 2) = "--" Or Mid$(p, state("at"), 2) = "&&" Then PatternBad p, "A class with sets in it can only be read in a pattern that is written out"
			End If
			state("at") = state("at") + 1
			If c = "\\" Then
				ends(k) = PatternEscape(p, list, size, state, True)
			Else
				ends(k) = AscW(c) And 65535
				If state("unicode") And (ends(k) And 64512) = 55296 And state("at") <= Len(p) Then
					t = AscW(Mid$(p, state("at"), 1)) And 65535
					If (t And 64512) = 56320 Then
						ends(k) = 65536 + (ends(k) - 55296) * 1024 + t - 56320
						state("at") = state("at") + 1
					End If
				End If
			End If
			If k = 0 Then
				If Mid$(p, state("at"), 1) <> "-" Or Mid$(p, state("at") + 1, 1) = "]" Then Exit For
				state("at") = state("at") + 1
			End If
		Next
		If k = 0 Then
			If ends(0) >= 0 Then PatternAdd list, size, ends(0), ends(0)
		ElseIf ends(0) < 0 Or ends(1) < 0 Then
			If state("unicode") Then PatternBad p, "Invalid character class"
			PatternAdd list, size, 45, 45
			If ends(0) >= 0 Then PatternAdd list, size, ends(0), ends(0)
			If ends(1) >= 0 Then PatternAdd list, size, ends(1), ends(1)
		Else
			If ends(1) < ends(0) Then PatternBad p, "Range out of order in character class"
			PatternAdd list, size, ends(0), ends(1)
		End If
	Loop
	state("at") = state("at") + 1
	PatternClass = PatternAddSet(sets, list, size, outside, state("i"), state("unicode"))
End Function`,
	),
	PatternEscape: P(
		['PatternBad', 'PatternAddAll', 'PatternHex', 'PatternRanges'],
		`' Reads what follows a \\: the character it means, or -1 when it added ranges to the list.
Public Function PatternEscape(ByRef p As String, ByRef list() As Long, ByRef size As Long, ByVal state As Object, ByVal inClass As Boolean) As Long
	Dim c As String, at As Long, t As Long, name As String, ranges As Variant
	at = state("at")
	c = Mid$(p, at, 1)
	If c = "" Then PatternBad p, "\\ at end of pattern"
	state("at") = at + 1
	PatternEscape = -1
	Select Case c
		Case "d", "D": ranges = Array(48, 57)
		Case "w", "W": ranges = Array(48, 57, 65, 90, 95, 95, 97, 122)
		Case "s", "S": ranges = Array(9, 13, 32, 32, 160, 160, 5760, 5760, 8192, 8202, 8232, 8233, 8239, 8239, 8287, 8287, 12288, 12288, 65279, 65279)
		Case "p", "P"
			If state("unicode") Then
				t = InStr(at, p, "}")
				If Mid$(p, at + 1, 1) <> "{" Or t = 0 Then PatternBad p, "Invalid property name"
				name = Mid$(p, at + 2, t - at - 2)
				ranges = PatternRanges(name)
				state("at") = t + 1
			End If
	End Select
	If IsArray(ranges) Then
		PatternAddAll list, size, ranges, c <> LCase$(c)
		Exit Function
	End If
	PatternEscape = AscW(c) And 65535
	Select Case c
		Case "t": PatternEscape = 9
		Case "n": PatternEscape = 10
		Case "v": PatternEscape = 11
		Case "f": PatternEscape = 12
		Case "r": PatternEscape = 13
		Case "b": If inClass Then PatternEscape = 8
		Case "c"
			If Mid$(p, at + 1, 1) Like "[A-Za-z]" Then
				PatternEscape = Asc(Mid$(p, at + 1, 1)) Mod 32
				state("at") = at + 2
			Else
				PatternEscape = 92
				state("at") = at
			End If
		Case "x"
			t = PatternHex(Mid$(p, at + 1, 2), 2)
			If t >= 0 Then
				PatternEscape = t
				state("at") = at + 3
			End If
		Case "u"
			t = PatternHex(Mid$(p, at + 1, 4), 4)
			If t >= 0 Then
				PatternEscape = t
				state("at") = at + 5
				If state("unicode") And (t And 64512) = 55296 And Mid$(p, at + 5, 2) = "\\u" Then
					t = PatternHex(Mid$(p, at + 7, 4), 4)
					If t >= 0 And (t And 64512) = 56320 Then
						PatternEscape = 65536 + (PatternEscape - 55296) * 1024 + t - 56320
						state("at") = at + 11
					End If
				End If
			ElseIf state("unicode") Then
				t = InStr(at, p, "}")
				If Mid$(p, at + 1, 1) <> "{" Or t = 0 Then PatternBad p, "Invalid Unicode escape"
				PatternEscape = PatternHex(Mid$(p, at + 2, t - at - 2), t - at - 2)
				If PatternEscape < 0 Or PatternEscape > 1114111 Then PatternBad p, "Invalid Unicode escape"
				state("at") = t + 1
			End If
		Case "0" To "7"
			' An octal number, up to 377.
			PatternEscape = Val(c)
			For t = 1 To 2
				c = Mid$(p, at + t, 1)
				If Not c Like "[0-7]" Then Exit For
				If PatternEscape * 8 + Val(c) > 255 Then Exit For
				PatternEscape = PatternEscape * 8 + Val(c)
				state("at") = at + t + 1
			Next
		Case Else
			If state("unicode") And (PatternEscape And 64512) = 55296 And at < Len(p) Then
				t = AscW(Mid$(p, at + 1, 1)) And 65535
				If (t And 64512) = 56320 Then
					PatternEscape = 65536 + (PatternEscape - 55296) * 1024 + t - 56320
					state("at") = at + 2
				End If
			End If
	End Select
End Function`,
	),
	PatternHex: P(
		[],
		`' The number hexadecimal digits write, or -1 when there are not that many.
Public Function PatternHex(ByVal digits As String, ByVal count As Long) As Long
	PatternHex = -1
	If Len(digits) < count Or count = 0 Or digits Like "*[!0-9A-Fa-f]*" Then Exit Function
	Do While Len(digits) > 1 And Left$(digits, 1) = "0"
		digits = Mid$(digits, 2)
	Loop
	If Len(digits) <= 6 Then PatternHex = Val("&H" & digits & "&")
End Function`,
	),
	PatternRanges: P(
		['PatternBad'],
		`' The characters of a Unicode property: none is used in a pattern that is written out.
Public Function PatternRanges(ByVal name As String) As Variant
	PatternBad "\\p{" & name & "}", "a property can only be read in a pattern that is written out"
End Function`,
	),
};
