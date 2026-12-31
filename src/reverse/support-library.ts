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
	IsSafeInteger: P(
		['IsInteger'],
		`' Number.isSafeInteger(value).
Public Function IsSafeInteger(ByVal value As Variant) As Boolean
	If IsInteger(value) Then IsSafeInteger = Abs(value) <= 9007199254740991#
End Function`,
	),
	ToNumber: P(
		['IsNumberText'],
		`' Number(value): no text is 0, True is 1. Text that is not a number is an error (TypeScript: NaN).
Public Function ToNumber(ByVal value As Variant) As Double
	Dim text As String
	If IsObject(value) Then
		If value Is Nothing Then Exit Function
		Err.Raise 13
	ElseIf VarType(value) = vbBoolean Then
		If value Then ToNumber = 1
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
	Else
		IsNotNumber = IsEmpty(value) Or Not (IsNumeric(value) Or VarType(value) = vbDate)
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
	NumberOrNull: P(
		['ToNumber', 'IsNotNumber'],
		`' Number(value) in code that asks whether it is NaN, which Null stands for.
Public Function NumberOrNull(ByVal value As Variant) As Variant
	If IsNotNumber(value) Then NumberOrNull = Null Else NumberOrNull = ToNumber(value)
End Function`,
	),
	LeadingNumber: P(
		[],
		`' parseInt(value) and parseFloat(value) in code that asks whether it is NaN, which Null stands for.
Public Function LeadingNumber(ByVal value As Variant, ByVal whole As Boolean) As Variant
	Dim text As String
	text = Trim$(CStr(value))
	If text Like "#*" Or text Like "[+-]#*" Or ((text Like ".#*" Or text Like "[+-].#*") And Not whole) Then
		If InStr(text, " ") > 0 Then text = Left$(text, InStr(text, " ") - 1)
		If whole Then LeadingNumber = Fix(Val(text)) Else LeadingNumber = Val(text)
	Else
		LeadingNumber = Null
	End If
End Function`,
	),
	ToInt32: P(
		[],
		`' x | 0: the number without its fraction, as 32 bits with a sign.
Public Function ToInt32(ByVal n As Double) As Long
	n = Fix(n)
	n = n - Int(n / 4294967296#) * 4294967296#
	If n >= 2147483648# Then n = n - 4294967296#
	ToInt32 = n
End Function`,
	),
	ShiftLeft: P(
		['ToInt32'],
		`' a << b.
Public Function ShiftLeft(ByVal a As Double, ByVal b As Double) As Long
	ShiftLeft = ToInt32(ToInt32(a) * 2 ^ (ToInt32(b) And 31))
End Function`,
	),
	ShiftRight: P(
		['ToInt32'],
		`' a >> b.
Public Function ShiftRight(ByVal a As Double, ByVal b As Double) As Long
	ShiftRight = Int(ToInt32(a) / 2 ^ (ToInt32(b) And 31))
End Function`,
	),
	ShiftRightZero: P(
		[],
		`' a >>> b: the number as 32 bits without a sign, moved to the right.
Public Function ShiftRightZero(ByVal a As Double, ByVal b As Long) As Double
	a = Fix(a)
	a = a - Int(a / 4294967296#) * 4294967296#
	ShiftRightZero = Int(a / 2 ^ (b And 31))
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
