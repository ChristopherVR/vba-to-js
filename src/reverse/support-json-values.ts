// The support module's JSON beyond plain values: numbers with every digit TypeScript writes, the
// function or list of names given to JSON.stringify, the function given to JSON.parse, and stores
// into an array inside a parsed value.
import { P, type SupportProcedure } from './support-procedure';

export const JSON_VALUE_PROCEDURES: Readonly<Record<string, SupportProcedure>> = {
	JsonNumber: P(
		['ExactDigits'],
		`' A number as TypeScript writes it: the shortest text that reads back as the same number.
Public Function JsonNumber(ByVal value As Variant) As String
	Dim x As Double, s As String, digits As String, point As Long, n As Long
	x = Abs(CDbl(value))
	If x = Fix(x) And x < 1E+15 Then
		JsonNumber = Format$(value, "0")
		Exit Function
	End If
	' The first 15 digits, and where the decimal point stands after them.
	s = Trim$(Str$(x))
	n = InStr(s, "E")
	If n > 0 Then
		point = CLng(Mid$(s, n + 1))
		s = Left$(s, n - 1)
	End If
	n = InStr(s, ".")
	If n = 0 Then n = Len(s) + 1
	point = point + n - 1
	digits = Replace(s, ".", "")
	Do While Left$(digits, 1) = "0"
		digits = Mid$(digits, 2)
		point = point - 1
	Loop
	' Most need no more; a very small number has fewer digits, the largest cannot be rounded up.
	If x < 1E-307 Or x > 1.797693134862315E+308 Then
		ExactDigits x, digits, point
	ElseIf Val("." & digits & "E" & point) <> x Then
		ExactDigits x, digits, point
	End If
	Do While Right$(digits, 1) = "0"
		digits = Left$(digits, Len(digits) - 1)
	Loop
	n = Len(digits)
	If n <= point And point <= 21 Then
		s = digits & String$(point - n, "0")
	ElseIf point > 0 And point <= 21 Then
		s = Left$(digits, point) & "." & Mid$(digits, point + 1)
	ElseIf point > -6 And point <= 0 Then
		s = "0." & String$(-point, "0") & digits
	Else
		s = Left$(digits, 1) & IIf(n > 1, "." & Mid$(digits, 2), "") & "e" & IIf(point > 0, "+", "-") & Abs(point - 1)
	End If
	JsonNumber = IIf(value < 0, "-", "") & s
End Function`,
	),
	ExactDigits: P(
		[],
		`' The fewest digits that read back as x, and where the decimal point stands after them.
Public Sub ExactDigits(ByVal x As Double, ByRef digits As String, ByRef point As Long)
	Dim m As Double, power As Long, high As Double, all As Variant, part As Variant, scaled As Variant, exponent As Long, partExponent As Long, n As Long, k As Long, t As Variant, size As Long
	' x is m * 2 ^ power, m a whole number.
	power = Int(Log(x) / Log(2#)) - 52
	If power < -1074 Then power = -1074
	If power < -500 Then m = x * 2# ^ 500 / 2# ^ (power + 500) Else m = x / 2# ^ power
	If m <> Fix(m) Then
		m = m * 2
		power = power - 1
	End If
	high = Fix(m / 67108864#)
	all = CDec(high) * CDec(67108864) + CDec(m - high * 67108864#)
	' 2 ^ power as a number from 1 to 10 and a power of ten, to 27 digits.
	scaled = CDec(1)
	part = CDec(IIf(power < 0, 5, 2))
	If power < 0 Then partExponent = -1
	n = Abs(power)
	Do While n > 0
		If n Mod 2 = 1 Then
			scaled = scaled * part
			exponent = exponent + partExponent
			If scaled >= 10 Then
				scaled = scaled / CDec(10)
				exponent = exponent + 1
			End If
		End If
		part = part * part
		partExponent = 2 * partExponent
		If part >= 10 Then
			part = part / CDec(10)
			partExponent = partExponent + 1
		End If
		n = n \\ 2
	Loop
	all = all * scaled
	size = Len(CStr(Fix(all)))
	For n = IIf(x < 1E-307, 1, 16) To 17
		If size > n Then t = all / CDec(10 ^ (size - n)) Else t = all * CDec(10 ^ (n - size))
		' (Halfway between two, the even one.)
		If t - Fix(t) = CDec(0.5) Then t = 2 * Fix((t + CDec(1)) / 2) Else t = Fix(t + CDec(0.5))
		For k = 0 To 2
			digits = CStr(t + Choose(k + 1, 0, 1, -1))
			point = size + exponent + Len(digits) - n
			' (Rounded up, the largest number has no such text of 16 digits.)
			If Not (point = 309 And Left$(digits & "0", 17) > "17976931348623158") Then
				If Val("." & digits & "E" & point) = x Then Exit Sub
			End If
		Next
	Next
End Sub`,
	),
	JsonObject: P(
		[],
		`' What an object that is no Dictionary has for JSON.
Public Function JsonObject(ByVal value As Object) As Variant
	Err.Raise 5, , "Only arrays, Dictionaries and values can be written as JSON"
End Function`,
	),
	JsonCall: P(
		[],
		`' What a function gives for a key and its value; the function takes that many of them.
Public Function JsonCall(ByVal f As Object, ByVal count As Long, ByVal key As String, ByVal value As Variant) As Variant
	Dim out As Variant
	Select Case count
		Case 0: out = Array(f.Apply())
		Case 1: out = Array(f.Apply(key))
		Case Else: out = Array(f.Apply(key, value))
	End Select
	If IsObject(out(0)) Then Set JsonCall = out(0) Else JsonCall = out(0)
End Function`,
	),
	JsonReplaced: P(
		['JsonCall', 'JsonObject'],
		`' A copy of a value with each part as the function of JSON.stringify(value, f) gives it.
Public Function JsonReplaced(ByVal key As String, ByVal value As Variant, ByVal f As Object, ByVal count As Long) As Variant
	Dim d As Object, name As Variant, item As Variant, i As Long, held As Variant
	held = Array(value)
	If IsObject(value) Then
		If Not value Is Nothing Then
			If TypeName(value) <> "Dictionary" Then held = Array(JsonObject(value))
		End If
	End If
	held = Array(JsonCall(f, count, key, held(0)))
	If IsObject(held(0)) Then
		If held(0) Is Nothing Then
			JsonReplaced = Null
			Exit Function
		End If
		If TypeName(held(0)) <> "Dictionary" Then held = Array(JsonObject(held(0)))
	End If
	If IsObject(held(0)) Then
		Set d = CreateObject("Scripting.Dictionary")
		For Each name In held(0).Keys
			item = Array(JsonReplaced(CStr(name), held(0)(name), f, count))
			If IsObject(item(0)) Then
				Set d(name) = item(0)
			ElseIf Not IsEmpty(item(0)) Then
				d(name) = item(0)
			End If
		Next
		Set JsonReplaced = d
	ElseIf IsArray(held(0)) And VarType(held(0)) <> vbArray + vbLong Then
		value = held(0)
		For i = LBound(value) To UBound(value)
			item = Array(JsonReplaced(CStr(i - LBound(value)), value(i), f, count))
			If IsObject(item(0)) Then Set value(i) = item(0) Else value(i) = item(0)
		Next
		JsonReplaced = value
	Else
		JsonReplaced = held(0)
	End If
End Function`,
	),
	JsonPicked: P(
		['JsonObject'],
		`' A copy of a value with only the keys named, in their order (JSON.stringify(value, names)).
Public Function JsonPicked(ByVal value As Variant, ByVal names As Variant) As Variant
	Dim d As Object, name As Variant, item As Variant, i As Long, held As Variant
	held = Array(value)
	If IsObject(value) Then
		If value Is Nothing Then
			JsonPicked = Null
			Exit Function
		End If
		If TypeName(value) <> "Dictionary" Then held = Array(JsonObject(value))
	End If
	If IsObject(held(0)) Then
		Set d = CreateObject("Scripting.Dictionary")
		For Each name In names
			If held(0).Exists(CStr(name)) And Not d.Exists(CStr(name)) Then
				item = Array(JsonPicked(held(0)(CStr(name)), names))
				If IsObject(item(0)) Then Set d(CStr(name)) = item(0) Else d(CStr(name)) = item(0)
			End If
		Next
		Set JsonPicked = d
	ElseIf IsArray(held(0)) And VarType(held(0)) <> vbArray + vbLong Then
		value = held(0)
		For i = LBound(value) To UBound(value)
			item = Array(JsonPicked(value(i), names))
			If IsObject(item(0)) Then Set value(i) = item(0) Else value(i) = item(0)
		Next
		JsonPicked = value
	Else
		JsonPicked = held(0)
	End If
End Function`,
	),
	JsonRevived: P(
		['JsonCall'],
		`' A parsed value with each part as the function of JSON.parse(text, f) gives it, the inner ones first.
Public Function JsonRevived(ByVal key As String, ByVal value As Variant, ByVal f As Object, ByVal count As Long) As Variant
	Dim name As Variant, item As Variant, i As Long
	If IsObject(value) Then
		For Each name In value.Keys
			item = Array(JsonRevived(CStr(name), value(name), f, count))
			If IsObject(item(0)) Then
				Set value(name) = item(0)
			ElseIf IsEmpty(item(0)) Then
				value.Remove name
			Else
				value(name) = item(0)
			End If
		Next
	ElseIf IsArray(value) Then
		For i = LBound(value) To UBound(value)
			item = Array(JsonRevived(CStr(i), value(i), f, count))
			If IsObject(item(0)) Then Set value(i) = item(0) Else value(i) = item(0)
		Next
	End If
	item = Array(JsonCall(f, count, key, value))
	If IsObject(item(0)) Then Set JsonRevived = item(0) Else JsonRevived = item(0)
End Function`,
	),
	JsonStore: P(
		['JsonStoreAt'],
		`' Stores a value into a part of a parsed value (p.list[0] = value): the names and indexes to it.
Public Sub JsonStore(ByRef target As Variant, ByVal value As Variant, ParamArray path() As Variant)
	Dim steps As Variant
	steps = path
	JsonStoreAt target, value, steps, 0
End Sub`,
	),
	JsonItem: P(
		[],
		`' value[key] of a parsed JSON value: an item of an array or of a Dictionary, whose keys are
' texts; Empty for none.
Public Function JsonItem(ByVal value As Variant, ByVal key As Variant) As Variant
	If IsObject(value) Then
		If Not value.Exists(CStr(key)) Then Exit Function
		If IsObject(value(CStr(key))) Then Set JsonItem = value(CStr(key)) Else JsonItem = value(CStr(key))
	ElseIf VarType(value) = vbString Then
		If key >= 0 And key < Len(value) Then JsonItem = Mid$(value, key + 1, 1)
	ElseIf key >= LBound(value) And key <= UBound(value) Then
		If IsObject(value(key)) Then Set JsonItem = value(key) Else JsonItem = value(key)
	End If
End Function`,
	),
	JsonStoreAt: P(
		[],
		`' An array read from another value is a copy, so it is changed and put back.
Public Sub JsonStoreAt(ByRef target As Variant, ByRef value As Variant, ByRef steps As Variant, ByVal at As Long)
	Dim inner As Variant, n As Long, key As Variant
	If IsObject(target) Then
		If TypeName(target) <> "Dictionary" Then
			If VarType(steps(at)) <> vbString Then
				' An item of a list that several names share.
				inner = target.items
				JsonStoreAt inner, value, steps, at
				target.items = inner
				Exit Sub
			End If
			' A field of an object of a class.
			If at = UBound(steps) Then
				If IsObject(value) Then CallByName target, steps(at), VbSet, value Else CallByName target, steps(at), VbLet, value
				Exit Sub
			End If
			If IsObject(CallByName(target, steps(at), VbGet)) Then Set inner = CallByName(target, steps(at), VbGet) Else inner = CallByName(target, steps(at), VbGet)
			JsonStoreAt inner, value, steps, at + 1
			If Not IsObject(inner) Then CallByName target, steps(at), VbLet, inner
			Exit Sub
		End If
		' The keys of parsed JSON are texts, those of other Dictionaries can be numbers.
		key = steps(at)
		If Not target.Exists(key) Then key = CStr(key)
	End If
	If at = UBound(steps) Then
		If IsArray(target) Then
			' A store past the end makes the array longer.
			n = steps(at)
			If n > UBound(target) Then
				If UBound(target) < 0 Then ReDim target(0 To n) Else ReDim Preserve target(0 To n)
			End If
			If IsObject(value) Then Set target(n) = value Else target(n) = value
		Else
			If IsObject(value) Then Set target(key) = value Else target(key) = value
		End If
		Exit Sub
	End If
	If IsArray(target) Then
		If IsObject(target(steps(at))) Then Set inner = target(steps(at)) Else inner = target(steps(at))
		JsonStoreAt inner, value, steps, at + 1
		If Not IsObject(inner) Then target(steps(at)) = inner
	Else
		If IsObject(target(key)) Then Set inner = target(key) Else inner = target(key)
		If IsEmpty(inner) Then Err.Raise 5, , "The parsed value has no part named " & steps(at)
		JsonStoreAt inner, value, steps, at + 1
		If Not IsObject(inner) Then target(key) = inner
	End If
End Sub`,
	),
};
