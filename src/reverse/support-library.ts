// The support module's procedures for library methods with no VBA function (see support.ts and
// desugar/library-methods.ts).
import { P, type SupportProcedure } from './support-procedure';

export const LIBRARY_PROCEDURES: Readonly<Record<string, SupportProcedure>> = {
	ArrayFlat: P(
		['ArrayPush'],
		`' The items of an array, with those of the arrays in it, depth levels down (xs.flat(depth)).
Public Function ArrayFlat(ByVal items As Variant, ByVal depth As Double) As Variant
	Dim out As Variant, inner As Variant, i As Long, j As Long
	out = Array()
	For i = LBound(items) To UBound(items)
		If IsArray(items(i)) And depth >= 1 Then
			inner = ArrayFlat(items(i), depth - 1)
			For j = LBound(inner) To UBound(inner)
				ArrayPush out, inner(j)
			Next
		Else
			ArrayPush out, items(i)
		End If
	Next
	ArrayFlat = out
End Function`,
	),
	ArrayToSpliced: P(
		['ArraySplice'],
		`' A copy of an array with count items from start replaced (xs.toSpliced(start, count, ...items)).
Public Function ArrayToSpliced(ByVal arr As Variant, ByVal startAt As Long, ByVal count As Variant, ByVal items As Variant) As Variant
	ArraySplice arr, startAt, count, items
	ArrayToSpliced = arr
End Function`,
	),
	ArrayWith: P(
		['ArrayLength', 'LetAny'],
		`' A copy of an array with another item at a position (xs.with(i, value)).
Public Function ArrayWith(ByVal arr As Variant, ByVal index As Long, ByVal value As Variant) As Variant
	If index < 0 Then index = index + ArrayLength(arr)
	LetAny arr(LBound(arr) + index), value
	ArrayWith = arr
End Function`,
	),
	ArrayKeys: P(
		['ArrayLength'],
		`' The positions of an array (xs.keys()).
Public Function ArrayKeys(ByVal arr As Variant) As Variant
	Dim out As Variant, i As Long
	out = Array()
	If ArrayLength(arr) > 0 Then ReDim out(0 To ArrayLength(arr) - 1)
	For i = 0 To ArrayLength(arr) - 1
		out(i) = i
	Next
	ArrayKeys = out
End Function`,
	),
	ArrayEntries: P(
		['ArrayLength'],
		`' The positions and items of an array, as Array(position, item) pairs (xs.entries()).
Public Function ArrayEntries(ByVal arr As Variant) As Variant
	Dim out As Variant, i As Long
	out = Array()
	If ArrayLength(arr) > 0 Then ReDim out(0 To ArrayLength(arr) - 1)
	For i = 0 To ArrayLength(arr) - 1
		out(i) = Array(i, arr(LBound(arr) + i))
	Next
	ArrayEntries = out
End Function`,
	),
	GroupBy: P(
		['ArrayPush'],
		`' The items by the key that f gives them (Object.groupBy(items, f)).
Public Function GroupBy(ByVal items As Variant, ByVal f As Object) As Object
	Dim out As Object, i As Long, key As String, group As Variant
	Set out = CreateObject("Scripting.Dictionary")
	For i = LBound(items) To UBound(items)
		key = CStr(f.Apply(items(i), i - LBound(items)))
		If out.Exists(key) Then group = out(key) Else group = Array()
		ArrayPush group, items(i)
		out(key) = group
	Next
	Set GroupBy = out
End Function`,
	),
	Clone: P(
		['LetAny'],
		`' A copy of a value with all that is in it (structuredClone(value)).
Public Function Clone(ByVal value As Variant) As Variant
	Dim out As Object, key As Variant, i As Long
	If IsArray(value) Then
		For i = LBound(value) To UBound(value)
			LetAny value(i), Clone(value(i))
		Next
		Clone = value
	ElseIf TypeName(value) = "Dictionary" Then
		Set out = CreateObject("Scripting.Dictionary")
		For Each key In value.Keys
			If IsObject(value(key)) Then Set out(key) = Clone(value(key)) Else out(key) = Clone(value(key))
		Next
		Set Clone = out
	ElseIf IsObject(value) Then
		Err.Raise 5, , "An object of a class cannot be cloned"
	Else
		Clone = value
	End If
End Function`,
	),
	JsonCopy: P(
		['LetAny', 'JsonObject', 'JsonText', 'JsonParse'],
		`' JSON.parse(JSON.stringify(value)), where a list that several names share gives another such list.
Public Function JsonCopy(ByVal value As Variant) As Variant
	Dim out As Object, key As Variant, item As Variant, i As Long
	If IsArray(value) Then
		For i = LBound(value) To UBound(value)
			LetAny item, JsonCopy(value(i))
			If IsEmpty(item) Then item = Null
			LetAny value(i), item
		Next
		JsonCopy = value
	ElseIf TypeName(value) = "Dictionary" Then
		Set out = CreateObject("Scripting.Dictionary")
		For Each key In value.Keys
			LetAny item, JsonCopy(value(key))
			If IsObject(item) Then
				Set out(CStr(key)) = item
			ElseIf Not IsEmpty(item) Then
				out(CStr(key)) = item
			End If
		Next
		Set JsonCopy = out
	Else
		' (A function has no text.)
		item = JsonText(value)
		If IsEmpty(item) Then Exit Function
		If IsObject(value) And item <> "null" Then item = Array(JsonCopy(JsonObject(value))) Else item = Array(JsonParse(item))
		LetAny JsonCopy, item(0)
	End If
End Function`,
	),
	IsSafeInteger: P(
		['IsInteger'],
		`' Number.isSafeInteger(value).
Public Function IsSafeInteger(ByVal value As Variant) As Boolean
	If IsInteger(value) Then IsSafeInteger = Abs(value) < 2 ^ 53
End Function`,
	),
	ToNumber: P(
		['IsNumberText', 'DateMs'],
		`' Number(value): no text is 0, True is 1. Text that is not a number is an error (TypeScript: NaN).
Public Function ToNumber(ByVal value As Variant) As Double
	Dim text As String
	If IsObject(value) Then
		If value Is Nothing Then Exit Function
		Err.Raise 13
	ElseIf VarType(value) = vbBoolean Then
		If value Then ToNumber = 1
	ElseIf VarType(value) = vbDate Then
		ToNumber = DateMs(value)
	ElseIf VarType(value) = vbString Then
		text = Trim$(value)
		If text = "" Then Exit Function
		If Not IsNumberText(text) Then Err.Raise 13
		If LCase$(Left$(text, 2)) = "0x" Then ToNumber = Val("&H" & Mid$(text, 3) & "&") Else ToNumber = Val(text)
	ElseIf Not IsNull(value) Then
		ToNumber = CDbl(value)
	End If
End Function`,
	),
	IsNumberText: P(
		[],
		`' Whether TypeScript reads the text as a number, whatever the system's decimal separator is.
Private Function IsNumberText(ByVal text As String) As Boolean
	Dim i As Long, digits As Long, state As Long, c As String
	If LCase$(Left$(text, 2)) = "0x" Then
		IsNumberText = Len(text) > 2 And Not Mid$(text, 3) Like "*[!0-9A-Fa-f]*"
		Exit Function
	End If
	For i = 1 To Len(text)
		c = Mid$(text, i, 1)
		If c Like "#" Then
			digits = digits + 1
		ElseIf c = "." And state = 0 Then
			state = 1
		ElseIf LCase$(c) = "e" And state < 2 And digits > 0 Then
			state = 2
			digits = 0
		ElseIf Not (c Like "[+-]" And (i = 1 Or LCase$(Mid$(" " & text, i, 1)) = "e")) Then
			Exit Function
		End If
	Next
	IsNumberText = digits > 0
End Function`,
	),
	IsNotNumber: P(
		['IsNumberText'],
		`' isNaN(value), where the value may be text or the Null that NumberOrNull gives.
Public Function IsNotNumber(ByVal value As Variant) As Boolean
	If VarType(value) = vbString Then
		IsNotNumber = Trim$(value) <> "" And Not IsNumberText(Trim$(value))
	ElseIf VarType(value) = vbDate Then
		IsNotNumber = CDbl(value) = -657434
	Else
		IsNotNumber = IsEmpty(value) Or Not IsNumeric(value)
	End If
End Function`,
	),
	NotANumber: P(
		[],
		`' NaN, which VBA has as Null: it goes through calculations and fails every comparison.
Public Function NotANumber() As Variant
	NotANumber = Null
End Function`,
	),
	Add: P(
		['ToText', 'ToNumber'],
		`' a + b for values whose types are not known: a sum of numbers, or the texts one after the other.
Public Function Add(ByVal a As Variant, ByVal b As Variant) As Variant
	If VarType(a) = vbDecimal And VarType(b) = vbDecimal Then
		Add = a + b
	ElseIf VarType(a) = vbString Or VarType(b) = vbString Or IsObject(a) Or IsObject(b) Or IsArray(a) Or IsArray(b) Then
		Add = ToText(a) & ToText(b)
	ElseIf IsNull(a) Or IsNull(b) Then
		Add = Null
	Else
		Add = ToNumber(a) + ToNumber(b)
	End If
End Function`,
	),
	ToInt32: P(
		[],
		`' x | 0: the number without its fraction, as 32 bits with a sign; 0 for NaN (Null).
Public Function ToInt32(ByVal n As Variant) As Long
	Dim d As Double
	If IsNull(n) Then Exit Function
	d = Fix(CDbl(n))
	If VarType(n) = vbBoolean Then d = -d
	d = d - Int(d / 4294967296#) * 4294967296#
	If d >= 2147483648# Then d = d - 4294967296#
	ToInt32 = d
End Function`,
	),
	ShiftLeft: P(
		['ToInt32'],
		`' a << b.
Public Function ShiftLeft(ByVal a As Variant, ByVal b As Variant) As Long
	ShiftLeft = ToInt32(ToInt32(a) * 2 ^ (ToInt32(b) And 31))
End Function`,
	),
	ShiftRight: P(
		['ToInt32'],
		`' a >> b.
Public Function ShiftRight(ByVal a As Variant, ByVal b As Variant) As Long
	ShiftRight = Int(ToInt32(a) / 2 ^ (ToInt32(b) And 31))
End Function`,
	),
	ShiftRightZero: P(
		['ToInt32'],
		`' a >>> b: the number as 32 bits without a sign, moved to the right.
Public Function ShiftRightZero(ByVal a As Variant, ByVal b As Variant) As Double
	Dim d As Double
	d = ToInt32(a)
	If d < 0 Then d = d + 4294967296#
	ShiftRightZero = Int(d / 2 ^ (ToInt32(b) And 31))
End Function`,
	),
	ToFixed: P(
		[],
		`' n.toFixed(digits), where the digits are not constant.
Public Function ToFixed(ByVal n As Double, ByVal digits As Variant) As String
	If digits < 0 Or digits > 100 Then Err.Raise 5, , "toFixed() digits argument must be between 0 and 100"
	If Fix(digits) = 0 Then ToFixed = Format$(n, "0") Else ToFixed = Format$(n, "0." & String$(Fix(digits), "0"))
End Function`,
	),
	ToPrecision: P(
		['ToExponential'],
		`' n.toPrecision(digits).
Public Function ToPrecision(ByVal n As Double, ByVal digits As Long) As String
	Dim power As Long, text As String
	If n <> 0 Then
		text = Format$(Abs(n), "0." & String$(digits - 1, "0") & "E+0")
		power = CLng(Mid$(text, InStr(text, "E") + 1))
	End If
	If power < -6 Or power >= digits Then
		ToPrecision = ToExponential(n, digits - 1)
	ElseIf digits - 1 - power > 0 Then
		ToPrecision = Format$(n, "0." & String$(digits - 1 - power, "0"))
	Else
		ToPrecision = Format$(n, "0")
	End If
End Function`,
	),
	ToExponential: P(
		[],
		`' n.toExponential(digits).
Public Function ToExponential(ByVal n As Double, ByVal digits As Long) As String
	Dim pattern As String
	pattern = "0"
	If digits > 0 Then pattern = "0." & String$(digits, "0")
	ToExponential = Replace(Format$(n, pattern & "E+0"), "E", "e")
End Function`,
	),
	UriEncode: P(
		['UriByte'],
		`' Text for an address: the UTF-8 bytes of other characters than letters, digits and kept as %XX.
Public Function UriEncode(ByVal text As String, ByVal kept As String) As String
	Dim i As Long, c As String, code As Long, low As Long
	For i = 1 To Len(text)
		c = Mid$(text, i, 1)
		code = AscW(c) And &HFFFF&
		If c Like "[A-Za-z0-9]" And code < 128 Or InStr(kept, c) > 0 Then
			UriEncode = UriEncode & c
		ElseIf code < 128 Then
			UriEncode = UriEncode & UriByte(code)
		ElseIf code < 2048 Then
			UriEncode = UriEncode & UriByte(192 + code \\ 64) & UriByte(128 + (code And 63))
		ElseIf code >= &HD800& And code < &HDC00& And i < Len(text) Then
			i = i + 1
			low = AscW(Mid$(text, i, 1)) And &HFFFF&
			code = 65536 + (code - &HD800&) * 1024 + (low - &HDC00&)
			UriEncode = UriEncode & UriByte(240 + code \\ 262144) & UriByte(128 + (code \\ 4096 And 63)) & UriByte(128 + (code \\ 64 And 63)) & UriByte(128 + (code And 63))
		Else
			UriEncode = UriEncode & UriByte(224 + code \\ 4096) & UriByte(128 + (code \\ 64 And 63)) & UriByte(128 + (code And 63))
		End If
	Next
End Function`,
	),
	ToBase64: P(
		[],
		`' btoa(text): three characters, each a byte, as four of the 64.
Public Function ToBase64(ByVal text As String) As String
	Const SIGNS As String = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
	Dim i As Long, k As Long, code As Long, bits As Long
	For i = 1 To Len(text) Step 3
		bits = 0
		For k = 0 To 2
			code = 0
			If i + k <= Len(text) Then code = AscW(Mid$(text, i + k, 1)) And &HFFFF&
			If code > 255 Then Err.Raise 5, , "The text has characters that btoa cannot write"
			bits = bits * 256 + code
		Next
		ToBase64 = ToBase64 & Mid$(SIGNS, bits \\ 262144 + 1, 1) & Mid$(SIGNS, (bits \\ 4096 And 63) + 1, 1)
		If i + 1 <= Len(text) Then ToBase64 = ToBase64 & Mid$(SIGNS, (bits \\ 64 And 63) + 1, 1) Else ToBase64 = ToBase64 & "="
		If i + 2 <= Len(text) Then ToBase64 = ToBase64 & Mid$(SIGNS, (bits And 63) + 1, 1) Else ToBase64 = ToBase64 & "="
	Next
End Function`,
	),
	FromBase64: P(
		[],
		`' atob(text): the characters of a text in base64, each a byte.
Public Function FromBase64(ByVal text As String) As String
	Const SIGNS As String = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
	Dim i As Long, at As Long, bits As Long, held As Long
	text = Replace(Replace(Replace(Replace(text, " ", ""), vbTab, ""), vbCr, ""), vbLf, "")
	If Len(text) Mod 4 = 0 Then
		If Right$(text, 2) = "==" Then text = Left$(text, Len(text) - 2)
		If Right$(text, 1) = "=" Then text = Left$(text, Len(text) - 1)
	End If
	If Len(text) Mod 4 = 1 Then Err.Raise 5, , "The text to be decoded is not correctly encoded"
	For i = 1 To Len(text)
		at = InStr(1, SIGNS, Mid$(text, i, 1), vbBinaryCompare)
		If at = 0 Then Err.Raise 5, , "The text to be decoded is not correctly encoded"
		bits = bits * 64 + at - 1
		held = held + 6
		If held >= 8 Then
			held = held - 8
			FromBase64 = FromBase64 & ChrW$(bits \\ 2 ^ held)
			bits = bits And 2 ^ held - 1
		End If
	Next
End Function`,
	),
	UriByte: P(
		[],
		`' A byte as %XX.
Private Function UriByte(ByVal value As Long) As String
	UriByte = "%" & Right$("0" & Hex$(value), 2)
End Function`,
	),
	UriDecode: P(
		[],
		`' The text of an address with %XX for the UTF-8 bytes of characters.
Public Function UriDecode(ByVal text As String) As String
	Dim i As Long, code As Long, more As Long
	i = 1
	Do While i <= Len(text)
		If Mid$(text, i, 1) <> "%" Then
			UriDecode = UriDecode & Mid$(text, i, 1)
			i = i + 1
		Else
			code = CLng("&H" & Mid$(text, i + 1, 2))
			i = i + 3
			If code < 128 Then
				more = 0
			ElseIf code < 224 Then
				more = 1
				code = code And 31
			ElseIf code < 240 Then
				more = 2
				code = code And 15
			Else
				more = 3
				code = code And 7
			End If
			For more = more To 1 Step -1
				code = code * 64 + (CLng("&H" & Mid$(text, i + 1, 2)) And 63)
				i = i + 3
			Next
			If code < 65536 Then
				UriDecode = UriDecode & ChrW$(code)
			Else
				code = code - 65536
				UriDecode = UriDecode & ChrW$(&HD800& + code \\ 1024) & ChrW$(&HDC00& + (code And 1023))
			End If
		End If
	Loop
End Function`,
	),
};
