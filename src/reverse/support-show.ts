// What `console.log` prints of an array or an object: laid out as Node does, `[ 1, 'a' ]` and
// `{ a: 1 }` on one line where it fits, else a line for each part. (The other values are `ToText`.)
import { P, type SupportProcedure } from './support-procedure';

export const SHOW_PROCEDURES: Readonly<Record<string, SupportProcedure>> = {
	ShowText: P(
		['ShowValue'],
		`' What console.log prints of a value: a text as it is, an array or an object with its parts.
Public Function ShowText(ByVal value As Variant, Optional ByVal kind As String) As String
	shownDepth = 0
	If IsObject(value) Then
		ShowText = ShowValue(value, 0, 0, kind)
	ElseIf VarType(value) = vbString Then
		ShowText = value
	Else
		ShowText = ShowValue(value, 0, 0, kind)
	End If
End Function`,
	),
	ShowItems: P(
		['ShowText'],
		`' The values of a list as console.log prints them, each after a space where something stands before.
Public Function ShowItems(ByVal values As Variant, Optional ByVal before As String) As String
	Dim value As Variant
	For Each value In values
		ShowItems = ShowItems & before & ShowText(value)
		before = " "
	Next
End Function`,
	),
	ShowValue: P(
		[
			'ArrayLength',
			'IsFunction',
			'IsoText',
			'IsShownNumber',
			'ShowColumns',
			'ShowFields',
			'ShowQuoted',
			'ToText',
		],
		`' A value inside what console.log prints. Below the third level only the kind of an object is said.
Private Function ShowValue(ByVal value As Variant, ByVal depth As Long, ByVal indent As Long, Optional ByVal kind As String) As String
	Dim parts() As String, label As String, opening As String, closing As String, brk As String
	Dim fields As Object, key As Variant, size As Long, n As Long, i As Long, total As Long, isNumbers As Boolean
	If IsObject(value) Then
		If value Is Nothing Then
			ShowValue = "null"
			Exit Function
		ElseIf IsFunction(value) Then
			ShowValue = "[Function (anonymous)]"
			Exit Function
		End If
		opening = "{"
		closing = "}"
		If TypeName(value) = "Dictionary" Then
			Set fields = value
			label = IIf(kind = "", "Object", kind)
			If kind <> "" Then opening = kind & "(" & fields.Count & ") {"
		Else
			Set fields = ShowFields(value, label)
			If fields Is Nothing Then
				If label = "Error" Then ShowValue = value.toString() Else ShowValue = ToText(value)
				If label = "Error" And depth > 0 Then ShowValue = "[" & ShowValue & "]"
				Exit Function
			End If
			If label <> "Object" Then opening = label & " {"
		End If
		size = fields.Count
	ElseIf IsArray(value) Then
		label = "Array"
		opening = "["
		closing = "]"
		size = ArrayLength(value)
	Else
		Select Case VarType(value)
			Case vbString: ShowValue = ShowQuoted(value, indent)
			Case vbDate: ShowValue = IsoText(value)
			Case vbDecimal: ShowValue = CStr(value) & "n"
			Case Else: ShowValue = ToText(value)
		End Select
		Exit Function
	End If
	If size = 0 Then
		ShowValue = opening & closing
		Exit Function
	ElseIf depth > 2 Then
		ShowValue = "[" & label & "]"
		Exit Function
	End If
	shownDepth = depth
	n = size
	If n > 100 And (label = "Array" Or kind <> "") Then n = 101
	ReDim parts(1 To n)
	If label = "Array" Then
		isNumbers = True
		For i = 1 To size
			If i <= 100 Then parts(i) = ShowValue(value(LBound(value) + i - 1), depth + 1, indent + 2)
			If isNumbers Then isNumbers = IsShownNumber(value(LBound(value) + i - 1))
		Next
	Else
		i = 0
		For Each key In fields.Keys
			i = i + 1
			If i > 100 And kind <> "" Then Exit For
			If kind = "Set" Then
				parts(i) = ShowValue(key, depth + 1, indent + 2)
			ElseIf kind = "Map" Then
				parts(i) = ShowValue(key, depth + 1, indent + 2) & " => "
				parts(i) = parts(i) & ShowValue(fields(key), depth + 1, indent + 2)
			Else
				If key Like "*[!A-Za-z0-9_]*" Or key Like "[0-9]*" Or key = "" Then parts(i) = ShowQuoted(key, 0) Else parts(i) = key
				parts(i) = parts(i) & ": " & ShowValue(fields(key), depth + 1, indent + 2)
			End If
		Next
	End If
	If n = 101 And size > 100 And (label = "Array" Or kind <> "") Then parts(101) = "... " & size - 100 & " more item" & IIf(size > 101, "s", "")
	If label = "Array" And n > 6 Then ShowColumns parts, IIf(size > 100, 100, n), indent, isNumbers
	If shownDepth - depth < 3 And UBound(parts) = n Then
		ShowValue = Join(parts, ", ")
		total = Len(ShowValue) + indent + Len(opening) + 12
		If total <= 80 And InStr(ShowValue, vbLf) = 0 Then
			ShowValue = opening & " " & ShowValue & " " & closing
			Exit Function
		End If
	End If
	brk = vbLf & Space$(indent)
	ShowValue = opening & brk & "  " & Join(parts, "," & brk & "  ") & brk & closing
End Function`,
		['Private shownDepth As Long'],
	),
	ShowMatch: P(
		['ShowValue'],
		`' What console.log prints of a match: its text and groups, and where it is.
Private Function ShowMatch(ByVal m As Object, ByVal depth As Long, ByVal indent As Long) As String
	Dim parts() As String, size As Long, i As Long, key As Variant, brk As String
	If depth > 2 Then
		ShowMatch = "[Array]"
		Exit Function
	End If
	size = m("length")
	ReDim parts(0 To size + 2)
	For i = 0 To size - 1
		parts(i) = ShowValue(m(i), depth + 1, indent + 2)
	Next
	i = size
	For Each key In Array("index", "input", "groups")
		parts(i) = key & ": undefined"
		If m.Exists(key) Then parts(i) = key & ": " & IIf(key = "groups", "[Object: null prototype] ", "") & ShowValue(m(key), depth + 1, indent + 2)
		i = i + 1
	Next
	ShowMatch = Join(parts, ", ")
	If Len(ShowMatch) + indent + 13 <= 80 And InStr(ShowMatch, vbLf) = 0 Then
		ShowMatch = "[ " & ShowMatch & " ]"
	Else
		brk = vbLf & Space$(indent)
		ShowMatch = "[" & brk & "  " & Join(parts, "," & brk & "  ") & brk & "]"
	End If
End Function`,
	),
	IsShownNumber: P(
		[],
		`' Whether console.log puts an item to the right of its column.
Private Function IsShownNumber(ByVal value As Variant) As Boolean
	If IsObject(value) Or IsArray(value) Then Exit Function
	Select Case VarType(value)
		Case vbByte, vbInteger, vbLong, vbSingle, vbDouble, vbCurrency, vbDecimal: IsShownNumber = True
	End Select
End Function`,
	),
	ShowColumns: P(
		[],
		`' Puts more than six items of an array in columns, a row in each part, where they are short enough.
Private Sub ShowColumns(ByRef parts() As String, ByVal n As Long, ByVal indent As Long, ByVal isNumbers As Boolean)
	Dim rows() As String, widths(0 To 14) As Long, total As Long, longest As Long, wide As Double
	Dim columns As Long, i As Long, column As Long, r As Long, part As String
	For i = 1 To n
		total = total + Len(parts(i)) + 2
		If Len(parts(i)) > longest Then longest = Len(parts(i))
	Next
	If (longest + 2) * 3 + indent >= 80 Then Exit Sub
	If total / (longest + 2) <= 5 And longest > 6 Then Exit Sub
	wide = longest - 1 - Sqr(longest + 2 - total / UBound(parts))
	If wide < 1 Then wide = 1
	columns = Int(Sqr(2.5 * wide * n) / wide + 0.5)
	If columns > Int((80 - indent) / (longest + 2)) Then columns = Int((80 - indent) / (longest + 2))
	If columns > 12 Then columns = 12
	If columns <= 1 Then Exit Sub
	For i = 1 To n
		column = (i - 1) Mod columns
		If Len(parts(i)) > widths(column) Then widths(column) = Len(parts(i))
	Next
	ReDim rows(1 To (n + columns - 1) \\ columns + UBound(parts) - n)
	For i = 1 To n
		column = (i - 1) Mod columns
		r = (i - 1) \\ columns + 1
		part = parts(i)
		If isNumbers Then part = Space$(widths(column) - Len(part)) & part
		If column < columns - 1 And i < n Then
			part = part & ", "
			If Not isNumbers Then part = part & Space$(widths(column) + 2 - Len(part))
		End If
		rows(r) = rows(r) & part
	Next
	If UBound(parts) > n Then rows(UBound(rows)) = parts(UBound(parts))
	parts = rows
End Sub`,
	),
	ShowQuoted: P(
		[],
		`' A text inside what console.log prints: 'a', or "it's". A long one of several lines has a line each.
' (After vbNullChar it is no text of the program: [Function: f].)
Private Function ShowQuoted(ByVal value As String, ByVal indent As Long) As String
	Dim q As String, c As String, i As Long, code As Long, lines As Variant
	If Left$(value, 1) = vbNullChar Then
		ShowQuoted = Mid$(value, 2)
		Exit Function
	End If
	If Len(value) > 16 And Len(value) > 76 - indent And InStr(value, vbLf) > 0 Then
		lines = Split(value, vbLf)
		For i = 0 To UBound(lines)
			If i < UBound(lines) Then
				ShowQuoted = ShowQuoted & ShowQuoted(lines(i) & vbLf, -1000000)
				If i < UBound(lines) - 1 Or lines(UBound(lines)) <> "" Then ShowQuoted = ShowQuoted & " +" & vbLf & Space$(indent + 2)
			ElseIf lines(i) <> "" Then
				ShowQuoted = ShowQuoted & ShowQuoted(lines(i), -1000000)
			End If
		Next
		Exit Function
	End If
	q = "'"
	If InStr(value, "'") > 0 Then
		If InStr(value, """") = 0 Then
			q = """"
		ElseIf InStr(value, "\`") = 0 And InStr(value, "\${") = 0 Then
			q = "\`"
		End If
	End If
	For i = 1 To Len(value)
		c = Mid$(value, i, 1)
		code = AscW(c)
		If c = "\\" Or (c = "'" And q = "'") Then
			c = "\\" & c
		ElseIf code >= 0 And code < 32 Or code = 127 Then
			Select Case code
				Case 8 To 13: c = "\\" & Mid$("btnvfr", code - 7, 1)
				Case Else: c = "\\x" & Right$("0" & Hex$(code), 2)
			End Select
		End If
		ShowQuoted = ShowQuoted & c
	Next
	ShowQuoted = q & ShowQuoted & q
End Function`,
	),
	ShowFields: P(
		[],
		`' The fields of an object of a class of the program, or Nothing for another object.
Private Function ShowFields(ByVal value As Object, ByRef label As String) As Object
End Function`,
	),
};
