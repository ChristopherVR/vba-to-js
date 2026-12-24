// The support module's own regular expressions, for what VBScript.RegExp has no form of: a program
// of numbers made from the pattern (support-pattern-parser.ts) and run here. Alternatives wait on a
// stack in an array, so a pattern never makes VBA call itself, however much it tries. The parts:
//   0 done                      1 char dir fold            2 set dir fold (an offset into `sets`)
//   3 offset: this, else there  4 offset: go there         5 r: r = position
//   6 group r dir: closes it    7 r: r = 0                 8 r low high greedy exit: again or leave
//   9 r start from to: a turn   10 r start low back        11 low high: repeats the one part after it
//   12 lines: ^                 13 lines: $                14 not: \b
//   15 group dir fold: \1       16 not exit: look around   17 found: the end of 16
import { PARSER_PROCEDURES } from './support-pattern-parser';
import { P, type SupportProcedure } from './support-procedure';

export const MATCHER_PROCEDURES: Readonly<Record<string, SupportProcedure>> = {
	PatternFind: P(
		['PatternRun', 'PatternInSet'],
		`' Looks for a pattern from a position on (only there with fixed). marks gets where the match and
' each of its groups start and end, -1 for a group without a part in it.
Public Function PatternFind(ByVal r As Object, ByRef str As String, ByVal start As Long, ByVal fixed As Boolean, ByRef marks() As Long) As Boolean
	Dim code() As Long, sets() As Long, text() As Byte, stack() As Long, i As Long, size As Long, ends As Long, c As Long
	code = r("code")
	sets = r("sets")
	text = str
	size = Len(str)
	ReDim stack(0 To 1023)
	ReDim marks(0 To r("marks") - 1)
	For i = 0 To UBound(marks)
		marks(i) = -1
	Next
	i = start
	Do While i <= size
		If Not fixed And code(0) = 1 And code(3) = 0 And code(1) < 65536 Then
			' A pattern that starts with a character can only match where it stands.
			Do While i < size
				If text(2 * i) + 256& * text(2 * i + 1) = code(1) Then Exit Do
				If code(1) >= 55296 And code(1) < 57344 Then Exit Do
				i = i + 1
			Loop
			If i = size Then Exit Do
		End If
		ends = PatternRun(code, sets, text, size, i, r("unicode"), marks, stack)
		If ends >= 0 Then
			marks(0) = i
			marks(1) = ends
			PatternFind = True
			Exit Do
		End If
		If fixed Then Exit Do
		c = 0
		If r("unicode") And i + 1 < size Then
			If (text(2 * i + 1) And 252) = 216 And (text(2 * i + 3) And 252) = 220 Then c = 1
		End If
		i = i + 1 + c
	Loop
End Function`,
	),
	PatternRun: P(
		['PatternChar', 'PatternFold', 'PatternInSet', 'PatternPush', 'PatternMark'],
		`' Runs a pattern at a position: where the match ends, or -1.
Public Function PatternRun(ByRef code() As Long, ByRef sets() As Long, ByRef text() As Byte, ByVal size As Long, ByVal start As Long, ByVal unicode As Boolean, ByRef marks() As Long, ByRef stack() As Long) As Long
	Dim pc As Long, pos As Long, top As Long, look As Long, ch As Long, i As Long, n As Long, a As Long, b As Long, ok As Boolean
	pos = start
	look = -1
	Do
		ok = True
		Select Case code(pc)
			Case 0
				PatternRun = pos
				Exit Function
			Case 1
				ch = PatternChar(text, size, pos, code(pc + 2), unicode)
				If code(pc + 3) <> 0 And ch >= 0 Then ch = PatternFold(ch, unicode)
				ok = ch = code(pc + 1)
				pc = pc + 4
			Case 2
				ch = PatternChar(text, size, pos, code(pc + 2), unicode)
				If ch < 0 Then ok = False Else ok = PatternInSet(sets, code(pc + 1), ch, code(pc + 3) <> 0, unicode)
				pc = pc + 4
			Case 3
				PatternPush stack, top, 1, pc + code(pc + 1), pos, 0
				pc = pc + 2
			Case 4
				pc = pc + code(pc + 1)
			Case 5
				PatternMark marks, stack, top, code(pc + 1), pos
				pc = pc + 2
			Case 6
				a = marks(code(pc + 2))
				b = pos
				If code(pc + 3) < 0 Then
					b = a
					a = pos
				End If
				PatternMark marks, stack, top, 2 * code(pc + 1), a
				PatternMark marks, stack, top, 2 * code(pc + 1) + 1, b
				pc = pc + 4
			Case 7
				PatternMark marks, stack, top, code(pc + 1), 0
				pc = pc + 2
			Case 8
				n = marks(code(pc + 1))
				If n < code(pc + 2) Then
					pc = pc + 6
				ElseIf n >= code(pc + 3) Then
					pc = pc + code(pc + 5)
				ElseIf code(pc + 4) <> 0 Then
					PatternPush stack, top, 1, pc + code(pc + 5), pos, 0
					pc = pc + 6
				Else
					PatternPush stack, top, 1, pc + 6, pos, 0
					pc = pc + code(pc + 5)
				End If
			Case 9
				PatternMark marks, stack, top, code(pc + 1), marks(code(pc + 1)) + 1
				PatternMark marks, stack, top, code(pc + 2), pos
				For i = 2 * code(pc + 3) To 2 * code(pc + 4) - 1
					If marks(i) <> -1 Then PatternMark marks, stack, top, i, -1
				Next
				pc = pc + 5
			Case 10
				' A turn that is not needed and takes no text ends the loop.
				ok = pos <> marks(code(pc + 2)) Or marks(code(pc + 1)) <= code(pc + 3)
				pc = pc + code(pc + 4)
			Case 11
				a = pos
				n = 0
				Do While n < code(pc + 2)
					i = pos
					ch = PatternChar(text, size, pos, 1, unicode)
					If ch >= 0 Then
						If code(pc + 3) = 2 Then
							If Not PatternInSet(sets, code(pc + 4), ch, code(pc + 6) <> 0, unicode) Then ch = -1
						Else
							If code(pc + 6) <> 0 Then ch = PatternFold(ch, unicode)
							If ch <> code(pc + 4) Then ch = -1
						End If
					End If
					If ch < 0 Then
						pos = i
						Exit Do
					End If
					n = n + 1
					If n = code(pc + 1) Then a = pos
				Loop
				ok = n >= code(pc + 1)
				pc = pc + 7
				If ok And pos > a Then PatternPush stack, top, 2, pc, pos, a
			Case 12, 13
				If code(pc) = 12 Then i = pos - 1 Else i = pos
				ok = i < 0 Or i >= size
				If Not ok And code(pc + 1) <> 0 Then
					Select Case text(2 * i) + 256& * text(2 * i + 1)
						Case 10, 13, 8232, 8233: ok = True
					End Select
				End If
				pc = pc + 2
			Case 14
				n = 0
				For i = pos - 1 To pos
					If i >= 0 And i < size Then
						Select Case text(2 * i) + 256& * text(2 * i + 1)
							Case 48 To 57, 65 To 90, 95, 97 To 122: n = n + 1
						End Select
					End If
				Next
				ok = (n = 1) = (code(pc + 1) = 0)
				pc = pc + 2
			Case 15
				a = marks(2 * code(pc + 1))
				b = marks(2 * code(pc + 1) + 1)
				If a >= 0 And b >= 0 Then
					n = b - a
					If code(pc + 2) < 0 Then i = pos - n Else i = pos
					ok = i >= 0 And i + n <= size
					Do While ok And b > a
						b = b - 1
						n = n - 1
						ch = text(2 * b) + 256& * text(2 * b + 1)
						If code(pc + 3) <> 0 Then
							ok = PatternFold(ch, unicode) = PatternFold(text(2 * (i + n)) + 256& * text(2 * (i + n) + 1), unicode)
						Else
							ok = ch = text(2 * (i + n)) + 256& * text(2 * (i + n) + 1)
						End If
					Loop
					If code(pc + 2) < 0 Then pos = i Else pos = pos + marks(2 * code(pc + 1) + 1) - a
				End If
				pc = pc + 4
			Case 16
				PatternPush stack, top, 3, pc, pos, look
				look = top - 4
				pc = pc + 3
			Case 17
				n = look
				look = stack(n + 3)
				If code(stack(n + 1) + 1) <> 0 Then
					Do While top > n + 4
						top = top - 4
						If stack(top) = 4 Then marks(stack(top + 1)) = stack(top + 2)
					Loop
					top = n
					ok = False
				Else
					' What it matched is kept, its alternatives are not.
					pos = stack(n + 2)
					For i = n + 4 To top - 4 Step 4
						If stack(i) = 4 Then
							stack(n) = 4
							stack(n + 1) = stack(i + 1)
							stack(n + 2) = stack(i + 2)
							n = n + 4
						End If
					Next
					top = n
					pc = pc + 1
				End If
		End Select
		Do Until ok
			If top = 0 Then
				PatternRun = -1
				Exit Function
			End If
			top = top - 4
			Select Case stack(top)
				Case 1
					pc = stack(top + 1)
					pos = stack(top + 2)
					ok = True
				Case 2
					pc = stack(top + 1)
					pos = stack(top + 2) - 1
					If unicode And pos > stack(top + 3) Then
						If (text(2 * pos + 1) And 252) = 220 And (text(2 * pos - 1) And 252) = 216 Then pos = pos - 1
					End If
					If pos > stack(top + 3) Then
						stack(top + 2) = pos
						top = top + 4
					End If
					ok = True
				Case 3
					look = stack(top + 3)
					If code(stack(top + 1) + 1) <> 0 Then
						pos = stack(top + 2)
						pc = stack(top + 1) + code(stack(top + 1) + 2)
						ok = True
					End If
				Case 4
					marks(stack(top + 1)) = stack(top + 2)
			End Select
		Loop
	Loop
End Function`,
	),
	PatternPush: P(
		[],
		`' Keeps something to go back to.
Public Sub PatternPush(ByRef stack() As Long, ByRef top As Long, ByVal kind As Long, ByVal a As Long, ByVal b As Long, ByVal c As Long)
	If top + 4 > UBound(stack) Then
		If top > 30000000 Then Err.Raise 28, , "The regular expression has too many ways to match this text"
		ReDim Preserve stack(0 To 2 * UBound(stack) + 1)
	End If
	stack(top) = kind
	stack(top + 1) = a
	stack(top + 2) = b
	stack(top + 3) = c
	top = top + 4
End Sub`,
	),
	PatternMark: P(
		['PatternPush'],
		`' Sets a mark, and keeps the one before it.
Public Sub PatternMark(ByRef marks() As Long, ByRef stack() As Long, ByRef top As Long, ByVal index As Long, ByVal value As Long)
	PatternPush stack, top, 4, index, marks(index), 0
	marks(index) = value
End Sub`,
	),
	PatternChar: P(
		[],
		`' The character after a position (before it for dir -1), and moves past it; -1 at the end.
Public Function PatternChar(ByRef text() As Byte, ByVal size As Long, ByRef pos As Long, ByVal dir As Long, ByVal unicode As Boolean) As Long
	Dim c As Long, other As Long
	PatternChar = -1
	If dir > 0 Then
		If pos >= size Then Exit Function
		c = text(2 * pos) + 256& * text(2 * pos + 1)
		pos = pos + 1
		If unicode And (c And 64512) = 55296 And pos < size Then
			other = text(2 * pos) + 256& * text(2 * pos + 1)
			If (other And 64512) = 56320 Then
				c = 65536 + (c - 55296) * 1024 + other - 56320
				pos = pos + 1
			End If
		End If
	Else
		If pos <= 0 Then Exit Function
		pos = pos - 1
		c = text(2 * pos) + 256& * text(2 * pos + 1)
		If unicode And (c And 64512) = 56320 And pos > 0 Then
			other = text(2 * pos - 2) + 256& * text(2 * pos - 1)
			If (other And 64512) = 55296 Then
				c = 65536 + (other - 55296) * 1024 + c - 56320
				pos = pos - 1
			End If
		End If
	End If
	PatternChar = c
End Function`,
	),
	PatternFold: P(
		[],
		`' A character as the i flag compares it.
Public Function PatternFold(ByVal c As Long, ByVal unicode As Boolean) As Long
	PatternFold = c
	If c > 65535 Then Exit Function
	If c >= 97 And c <= 122 Then PatternFold = c - 32
	If c < 128 Then Exit Function
	Select Case c
		Case 962: PatternFold = 931
		Case 181: PatternFold = 924
		Case 383: If unicode Then PatternFold = 83
		Case 7838: If unicode Then PatternFold = 223
		Case 8486: If unicode Then PatternFold = 937
		Case 8490: If unicode Then PatternFold = 75
		Case 8491: If unicode Then PatternFold = 197
		Case Else
			PatternFold = AscW(UCase$(ChrW$(c))) And 65535
			If PatternFold < 128 Then PatternFold = c
	End Select
End Function`,
	),
	PatternInSet: P(
		['PatternFold'],
		`' Whether a set of characters has one: the set is a count, whether it is negated, and ranges in order.
Public Function PatternInSet(ByRef sets() As Long, ByVal offset As Long, ByVal c As Long, ByVal fold As Boolean, ByVal unicode As Boolean) As Boolean
	Dim low As Long, high As Long, middle As Long, turn As Long, found As Boolean
	For turn = 1 To IIf(fold, 3, 1)
		If turn = 2 Then c = PatternFold(c, unicode)
		If turn = 3 And c < 65536 Then c = AscW(LCase$(ChrW$(c))) And 65535
		low = 0
		high = sets(offset) - 1
		Do While low <= high
			middle = (low + high) \\ 2
			If c < sets(offset + 2 + 2 * middle) Then
				high = middle - 1
			ElseIf c > sets(offset + 3 + 2 * middle) Then
				low = middle + 1
			Else
				found = True
				Exit Do
			End If
		Loop
		If found Then Exit For
	Next
	PatternInSet = found <> (sets(offset + 1) <> 0)
End Function`,
	),
	...PARSER_PROCEDURES,
};
