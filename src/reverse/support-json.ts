// The support module's JSON: `JSON.stringify` and `JSON.parse` over Dictionaries, arrays and values.
import { JSON_VALUE_PROCEDURES } from './support-json-values';
import { P, type SupportProcedure } from './support-procedure';

export const JSON_PROCEDURES: Readonly<Record<string, SupportProcedure>> = {
	JsonText: P(
		['JsonQuote', 'JsonNumber', 'JsonObject'],
		`' JSON.stringify(value, null, indent): Empty when the value has no JSON (undefined).
Public Function JsonText(ByVal value As Variant, Optional ByVal indent As Variant = "", Optional ByVal margin As String = "") As Variant
	Dim inner As String, brk As String, out As String, item As Variant, key As Variant, i As Long
	If VarType(indent) <> vbString Then indent = Space$(IIf(indent > 10, 10, indent))
	inner = margin & indent
	If Len(indent) > 0 Then brk = vbLf
	If IsObject(value) Then
		If value Is Nothing Then
			JsonText = "null"
			Exit Function
		End If
		If TypeName(value) <> "Dictionary" Then
			JsonText = JsonText(JsonObject(value), indent, margin)
			Exit Function
		End If
		For Each key In value.Keys
			item = JsonText(value(key), indent, inner)
			If Not IsEmpty(item) Then
				If Len(out) > 0 Then out = out & "," & brk
				out = out & IIf(Len(indent) > 0, inner, "") & JsonQuote(CStr(key)) & ":" & IIf(Len(indent) > 0, " ", "") & item
			End If
		Next
		If Len(out) = 0 Then JsonText = "{}" Else JsonText = "{" & brk & out & brk & IIf(Len(indent) > 0, margin, "") & "}"
	ElseIf IsArray(value) Then
		For i = LBound(value) To UBound(value)
			item = JsonText(value(i), indent, inner)
			If IsEmpty(item) Then item = "null"
			If i > LBound(value) Then out = out & "," & brk
			out = out & IIf(Len(indent) > 0, inner, "") & item
		Next
		If Len(out) = 0 Then JsonText = "[]" Else JsonText = "[" & brk & out & brk & IIf(Len(indent) > 0, margin, "") & "]"
	ElseIf IsNull(value) Then
		JsonText = "null"
	ElseIf VarType(value) = vbString Then
		JsonText = JsonQuote(value)
	ElseIf VarType(value) = vbBoolean Then
		If value Then JsonText = "true" Else JsonText = "false"
	ElseIf VarType(value) = vbDate Then
		Err.Raise 5, , "A Date is local time, which JSON has no text for: write its fields"
	ElseIf VarType(value) = vbDecimal Then
		Err.Raise 13, , "A BigInt has no JSON"
	ElseIf Not IsEmpty(value) Then
		JsonText = JsonNumber(value)
	End If
End Function`,
	),
	JsonQuote: P(
		[],
		`' Text as a JSON string.
Public Function JsonQuote(ByVal text As String) As String
	Dim i As Long, c As String, out As String
	For i = 1 To Len(text)
		c = Mid$(text, i, 1)
		Select Case AscW(c)
			Case 34, 92: out = out & "\\" & c
			Case 8: out = out & "\\b"
			Case 9: out = out & "\\t"
			Case 10: out = out & "\\n"
			Case 12: out = out & "\\f"
			Case 13: out = out & "\\r"
			Case 0 To 31: out = out & "\\u" & LCase$(Right$("000" & Hex$(AscW(c)), 4))
			Case Else: out = out & c
		End Select
	Next
	JsonQuote = """" & out & """"
End Function`,
	),
	JsonParse: P(
		['JsonRead', 'JsonNext'],
		`' JSON.parse(text): Dictionaries, arrays, text, numbers (Double), Booleans and Null.
Public Function JsonParse(ByVal text As String) As Variant
	Dim at As Long, value As Variant
	at = 1
	JsonRead text, at, value
	If JsonNext(text, at) <= Len(text) Then Err.Raise 5, , "Unexpected text after the JSON at position " & (at - 1)
	If IsObject(value) Then Set JsonParse = value Else JsonParse = value
End Function`,
	),
	JsonNext: P(
		[],
		`' Moves past spaces and line ends, and gives where the next part starts.
Public Function JsonNext(ByRef text As String, ByRef at As Long) As Long
	Do While at <= Len(text)
		If InStr(" " & vbTab & vbCr & vbLf, Mid$(text, at, 1)) = 0 Then Exit Do
		at = at + 1
	Loop
	JsonNext = at
End Function`,
	),
	JsonRead: P(
		['JsonNext', 'JsonString', 'ArrayPush'],
		`' Reads the value that starts at a position, and moves past it.
Public Function JsonRead(ByRef text As String, ByRef at As Long, ByRef value As Variant) As Boolean
	Dim c As String, key As String, item As Variant, d As Object, list As Variant, start As Long, n As String
	c = Mid$(text, JsonNext(text, at), 1)
	start = at
	JsonRead = True
	Select Case c
		Case "{"
			Set d = CreateObject("Scripting.Dictionary")
			at = at + 1
			If Mid$(text, JsonNext(text, at), 1) = "}" Then
				at = at + 1
			Else
				Do
					JsonNext text, at
					key = JsonString(text, at)
					If Mid$(text, JsonNext(text, at), 1) <> ":" Then GoTo Bad
					at = at + 1
					item = Empty
					JsonRead text, at, item
					If IsObject(item) Then Set d(key) = item Else d(key) = item
					c = Mid$(text, JsonNext(text, at), 1)
					at = at + 1
				Loop While c = ","
				If c <> "}" Then GoTo Bad
			End If
			Set value = d
		Case "["
			list = Array()
			at = at + 1
			If Mid$(text, JsonNext(text, at), 1) = "]" Then
				at = at + 1
			Else
				Do
					item = Empty
					JsonRead text, at, item
					ArrayPush list, item
					c = Mid$(text, JsonNext(text, at), 1)
					at = at + 1
				Loop While c = ","
				If c <> "]" Then GoTo Bad
			End If
			value = list
		Case """"
			value = JsonString(text, at)
		Case "-", "0" To "9"
			Do While at <= Len(text)
				If InStr("0123456789+-.eE", Mid$(text, at, 1)) = 0 Then Exit Do
				at = at + 1
			Loop
			n = Mid$(text, start, at - start)
			If n Like "*[!0-9]" Or n Like "0#*" Or n Like "-0#*" Or n Like "*.[!0-9]*" Then GoTo Bad
			value = Val(n)
		Case Else
			If Mid$(text, at, 4) = "true" Then
				value = True
				at = at + 4
			ElseIf Mid$(text, at, 5) = "false" Then
				value = False
				at = at + 5
			ElseIf Mid$(text, at, 4) = "null" Then
				value = Null
				at = at + 4
			Else
				GoTo Bad
			End If
	End Select
	Exit Function
Bad:
	Err.Raise 5, , "Unexpected text in the JSON at position " & (at - 1)
End Function`,
	),
	JsonString: P(
		[],
		`' Reads the JSON string that starts at a position, and moves past it.
Public Function JsonString(ByRef text As String, ByRef at As Long) As String
	Dim c As String, out As String
	If Mid$(text, at, 1) <> """" Then Err.Raise 5, , "Unexpected text in the JSON at position " & (at - 1)
	Do
		at = at + 1
		c = Mid$(text, at, 1)
		If c = """" Then Exit Do
		If c = "" Then Err.Raise 5, , "The JSON ends inside a string"
		If AscW(c) >= 0 And AscW(c) < 32 Then Err.Raise 5, , "Unexpected text in the JSON at position " & (at - 1)
		If c = "\\" Then
			at = at + 1
			c = Mid$(text, at, 1)
			Select Case c
				Case "b": c = Chr$(8)
				Case "f": c = Chr$(12)
				Case "n": c = vbLf
				Case "r": c = vbCr
				Case "t": c = vbTab
				Case "u"
					c = ChrW$(CLng("&H" & Mid$(text, at + 1, 4)))
					at = at + 4
				Case """", "\\", "/"
				Case Else: Err.Raise 5, , "Unexpected text in the JSON at position " & (at - 1)
			End Select
		End If
		out = out & c
	Loop
	at = at + 1
	JsonString = out
End Function`,
	),
	...JSON_VALUE_PROCEDURES,
};

/** JSON.parse in a program whose errors are objects: it throws one of the class for SyntaxError. */
export const parseAsObject = (cls: string): SupportProcedure =>
	P(
		['JsonRead', 'JsonNext', 'ThrowValue'],
		`' JSON.parse(text): Dictionaries, arrays, text, numbers (Double), Booleans and Null.
Public Function JsonParse(ByVal text As String) As Variant
	Dim at As Long, value As Variant, made As ${cls}
	On Error GoTo Failed
	at = 1
	JsonRead text, at, value
	If JsonNext(text, at) <= Len(text) Then Err.Raise 5, , "Unexpected text after the JSON at position " & (at - 1)
	If IsObject(value) Then Set JsonParse = value Else JsonParse = value
	Exit Function
Failed:
	Set made = New ${cls}
	made.message = Err.Description
	Resume Thrown
Thrown:
	On Error GoTo 0
	ThrowValue made
End Function`,
	);
