// The support module's string procedures (see support.ts), with positions from 0 as TypeScript
// gives them, and the methods strings and arrays share (`includes`, `indexOf`, `slice`,
// `concat`) for a value whose type is only known when it runs.
import { P, type SupportProcedure } from './support-procedure';

export const STRING_PROCEDURES: Readonly<Record<string, SupportProcedure>> = {
	StrRepeat: P(
		[],
		`' Truncate the count before choosing the result, including for an empty string.
Public Function StrRepeat(ByVal s As String, Optional ByVal repetitions As Variant) As String
	Dim count As Double
	If IsMissing(repetitions) Or IsEmpty(repetitions) Or IsNull(repetitions) Then Exit Function
	If IsObject(repetitions) Then
		If repetitions Is Nothing Then Exit Function
	End If
	If VarType(repetitions) = vbBoolean Then
		If repetitions Then count = 1
	Else
		count = Fix(CDbl(repetitions))
	End If
	If count < 0 Then Err.Raise 5
	If count = 0 Or Len(s) = 0 Then Exit Function
	If count > Fix(2147483647# / Len(s)) Then Err.Raise 6
	StrRepeat = Replace(Space$(CLng(count)), " ", s, 1, -1, vbBinaryCompare)
End Function`,
	),
	StrTrim: P(
		['IsTrimCodeUnit'],
		`' Match ECMAScript WhiteSpace and LineTerminator, not VBA's space-only Trim.
Public Function StrTrim(ByVal s As String, ByVal fromStart As Boolean, ByVal fromEnd As Boolean) As String
	Dim first As Long, last As Long
	first = 1
	last = Len(s)
	If fromStart Then
		Do While first <= last
			If Not IsTrimCodeUnit(Mid$(s, first, 1)) Then Exit Do
			first = first + 1
		Loop
	End If
	If fromEnd Then
		Do While last >= first
			If Not IsTrimCodeUnit(Mid$(s, last, 1)) Then Exit Do
			last = last - 1
		Loop
	End If
	If first <= last Then StrTrim = Mid$(s, first, last - first + 1)
End Function`,
	),
	IsTrimCodeUnit: P(
		[],
		`Public Function IsTrimCodeUnit(ByVal unit As String) As Boolean
	Select Case CLng(AscW(unit)) And 65535
		Case 9 To 13, 32, 160, 5760, 8192 To 8202, 8232, 8233, 8239, 8287, 12288, 65279
			IsTrimCodeUnit = True
	End Select
End Function`,
	),
	StrItem: P(
		[],
		`' One UTF-16 code unit of a text (s[i]); Empty when it has none there.
Public Function StrItem(ByVal s As String, ByVal index As Double) As Variant
	If index >= 0 And index < Len(s) Then StrItem = Mid$(s, index + 1, 1)
End Function`,
	),
	StrAt: P(
		['ElementIndex'],
		`' One UTF-16 code unit at a position (s.at(i)); Empty when out of range.
Public Function StrAt(ByVal s As String, Optional ByVal index As Variant) As Variant
	Dim i As Long
	i = ElementIndex(index, Len(s), True)
	If i >= 0 Then StrAt = Mid$(s, i + 1, 1)
End Function`,
	),
	StrReplace: P(
		[],
		`' s.replace(find, by) of texts: $& in by is the text found, $$ a dollar, and $ with a quote what
' stands before or after it.
Public Function StrReplace(ByVal s As String, ByVal find As String, ByVal by As String, ByVal all As Boolean) As String
	Dim at As Long, start As Long, i As Long
	start = 1
	at = InStr(s, find)
	Do While at > 0
		StrReplace = StrReplace & Mid$(s, start, at - start)
		i = 1
		Do While i <= Len(by)
			Select Case Mid$(by, i, 2)
				Case "$$": StrReplace = StrReplace & "$"
				Case "$&": StrReplace = StrReplace & find
				Case "$" & ChrW$(96): StrReplace = StrReplace & Left$(s, at - 1)
				Case "$'": StrReplace = StrReplace & Mid$(s, at + Len(find))
				Case Else
					StrReplace = StrReplace & Mid$(by, i, 1)
					i = i - 1
			End Select
			i = i + 2
		Loop
		start = at + Len(find)
		If Not all Or start > Len(s) Then Exit Do
		at = InStr(IIf(Len(find) = 0, start + 1, start), s, find)
	Loop
	StrReplace = StrReplace & Mid$(s, start)
End Function`,
	),
	StrCharAt: P(
		['ElementIndex'],
		`' One UTF-16 code unit at a position (s.charAt(i)); an empty String when out of range.
Public Function StrCharAt(ByVal s As String, Optional ByVal index As Variant) As String
	Dim i As Long
	i = ElementIndex(index, Len(s), False)
	If i >= 0 Then StrCharAt = Mid$(s, i + 1, 1)
End Function`,
	),
	StrCodePointAt: P(
		['ElementIndex'],
		`' Read one Unicode code point at a UTF-16 position, or Empty when out of range.
Public Function StrCodePointAt(ByVal s As String, Optional ByVal index As Variant) As Variant
	Dim i As Long, size As Long, firstUnit As Long, secondUnit As Long
	size = Len(s)
	i = ElementIndex(index, size, False)
	If i < 0 Then Exit Function
	firstUnit = CLng(AscW(Mid$(s, i + 1, 1))) And 65535
	StrCodePointAt = firstUnit
	If firstUnit >= 55296 And firstUnit <= 56319 And i < size - 1 Then
		secondUnit = CLng(AscW(Mid$(s, i + 2, 1))) And 65535
		If secondUnit >= 56320 And secondUnit <= 57343 Then
			StrCodePointAt = 65536 + (firstUnit - 55296) * 1024 + (secondUnit - 56320)
		End If
	End If
End Function`,
	),
	StrFromCodePoints: P(
		[],
		`' Build a UTF-16 string from individual code points or arrays of them, rejecting invalid numbers.
Public Function StrFromCodePoints(ParamArray points() As Variant) As String
	Dim part As Variant, item As Variant, point As Double, code As Long, text As String
	For Each part In points
		If IsArray(part) Or IsObject(part) Then
			For Each item In part
				text = text & StrFromCodePoints(item)
			Next
			GoTo NextPart
		End If
		If IsEmpty(part) Then Err.Raise 5
		point = CDbl(part)
		If point < 0 Or point > 1114111 Then Err.Raise 5
		If point <> Fix(point) Then Err.Raise 5
		code = CLng(point)
		If code < 65536 Then
			text = text & ChrW(code)
		Else
			code = code - 65536
			text = text & ChrW(55296 + code \\ 1024) & ChrW(56320 + code Mod 1024)
		End If
NextPart:
	Next
	StrFromCodePoints = text
End Function`,
	),
	StrFromCharCodes: P(
		[],
		`' Truncate each finite number and keep its unsigned 16 bits without narrowing first; an array or
' a Set stands for its items.
Public Function StrFromCharCodes(ParamArray units() As Variant) As String
	Dim part As Variant, item As Variant, whole As Double, text As String
	For Each part In units
		If IsArray(part) Or IsObject(part) Then
			For Each item In part
				text = text & StrFromCharCodes(item)
			Next
		Else
			whole = Fix(CDbl(part))
			text = text & ChrW(whole - 65536# * Int(whole / 65536#))
		End If
	Next
	StrFromCharCodes = text
End Function`,
	),
	StrSlice: P(
		['Position'],
		`' Part of a string (s.slice(start, end)); a negative position counts from the end.
Public Function StrSlice(ByVal s As String, Optional ByVal startAt As Variant, Optional ByVal endAt As Variant) As String
	Dim a As Long, b As Long
	a = Position(startAt, Len(s), 0)
	b = Position(endAt, Len(s), Len(s))
	If b > a Then StrSlice = Mid$(s, a + 1, b - a)
End Function`,
	),
	StrSubstr: P(
		['Position'],
		`' A negative start counts from the end, but the length cannot be negative.
Public Function StrSubstr(ByVal s As String, Optional ByVal startAt As Variant, Optional ByVal length As Variant) As String
	Dim a As Long, remaining As Long, take As Long
	a = Position(startAt, Len(s), 0)
	remaining = Len(s) - a
	take = Position(length, remaining, remaining, False)
	If take > 0 Then StrSubstr = Mid$(s, a + 1, take)
End Function`,
	),
	StrSubstring: P(
		['Position'],
		`' Part of a string (s.substring(start, end)): clamp both positions and swap reversed bounds.
Public Function StrSubstring(ByVal s As String, Optional ByVal startAt As Variant, Optional ByVal endAt As Variant) As String
	Dim a As Long, b As Long, size As Long
	size = Len(s)
	a = Position(startAt, size, 0, False)
	b = Position(endAt, size, size, False)
	If a < b Then
		StrSubstring = Mid$(s, a + 1, b - a)
	ElseIf b < a Then
		StrSubstring = Mid$(s, b + 1, a - b)
	End If
End Function`,
	),
	StrPad: P(
		['StrRepeat', 'ToText'],
		`' Pad with just the required whole repetitions and UTF-16 prefix.
Public Function StrPad(ByVal s As String, ByVal atStart As Boolean, Optional ByVal target As Variant, Optional ByVal fill As Variant) As String
	Dim length As Double, needed As Long, width As Long, filler As String, pad As String
	StrPad = s
	If IsMissing(target) Or IsEmpty(target) Or IsNull(target) Or IsObject(target) Then Exit Function
	If VarType(target) = vbBoolean Then
		If target Then length = 1
	ElseIf IsNumeric(target) Then
		length = Fix(CDbl(target))
	End If
	If length <= Len(s) Then Exit Function
	If IsMissing(fill) Or IsEmpty(fill) Then
		filler = " "
	Else
		filler = ToText(fill)
	End If
	width = Len(filler)
	If width = 0 Then Exit Function
	If length > 2147483647# Then Err.Raise 6
	needed = CLng(length) - Len(s)
	pad = StrRepeat(filler, needed \\ width) & Left$(filler, needed Mod width)
	If atStart Then StrPad = pad & s Else StrPad = s & pad
End Function`,
	),
	StrStartsWith: P(
		[],
		`' Whether a string starts with another at a zero-based, clamped position.
Public Function StrStartsWith(ByVal s As String, ByVal t As String, Optional ByVal position As Double = 0) As Boolean
	Dim offset As Long
	If Len(t) = 0 Then
		StrStartsWith = True
		Exit Function
	End If
	If position >= Len(s) Then Exit Function
	If position > 0 Then offset = Fix(position)
	If Len(t) > Len(s) - offset Then Exit Function
	StrStartsWith = StrComp(Mid$(s, offset + 1, Len(t)), t, vbBinaryCompare) = 0
End Function`,
	),
	StrEndsWith: P(
		[],
		`' Whether a string prefix ending at a zero-based, clamped position has this suffix.
Public Function StrEndsWith(ByVal s As String, ByVal t As String, Optional ByVal endPosition As Variant) As Boolean
	Dim limit As Long, width As Long
	width = Len(t)
	If width = 0 Then
		StrEndsWith = True
		Exit Function
	End If
	limit = Len(s)
	If IsMissing(endPosition) Then endPosition = limit
	If IsEmpty(endPosition) Then endPosition = limit
	If IsNull(endPosition) Then Exit Function
	If endPosition <= 0 Then Exit Function
	If endPosition < limit Then limit = Fix(endPosition)
	If width > limit Then Exit Function
	StrEndsWith = StrComp(Mid$(s, limit - width + 1, width), t, vbBinaryCompare) = 0
End Function`,
	),
	StrIndexOf: P(
		[],
		`' Match from a clamped, zero-based UTF-16 position.
Public Function StrIndexOf(ByVal s As String, ByVal t As String, Optional ByVal position As Double = 0) As Long
	Dim offset As Long, size As Long
	size = Len(s)
	If position >= size Then
		offset = size
	ElseIf position > 0 Then
		offset = Fix(position)
	End If
	If Len(t) = 0 Then
		StrIndexOf = offset
	ElseIf Len(t) > size - offset Then
		StrIndexOf = -1
	Else
		StrIndexOf = InStr(offset + 1, s, t, vbBinaryCompare) - 1
	End If
End Function`,
	),
	StrLastIndexOf: P(
		[],
		`' Limit the match start, not its end, and keep an empty needle at that position.
Public Function StrLastIndexOf(ByVal s As String, ByVal t As String, Optional ByVal position As Variant) As Long
	Dim offset As Long, width As Long, size As Long
	size = Len(s)
	offset = size
	If Not IsMissing(position) Then
		If IsNull(position) Then
			offset = 0
		ElseIf Not IsEmpty(position) Then
			If position <= 0 Then
				offset = 0
			ElseIf position < size Then
				offset = Fix(position)
			End If
		End If
	End If
	width = Len(t)
	If width = 0 Then
		StrLastIndexOf = offset
	ElseIf width > size Then
		StrLastIndexOf = -1
	Else
		If offset > size - width Then offset = size - width
		StrLastIndexOf = InStrRev(s, t, offset + width, vbBinaryCompare) - 1
	End If
End Function`,
	),
	StrLetters: P(
		[],
		`' The characters of a string ([...s]): two halves of one (an emoji) stay together.
Public Function StrLetters(ByVal s As String) As Variant
	Dim out As Variant, i As Long, n As Long
	out = Array()
	If Len(s) > 0 Then ReDim out(0 To Len(s) - 1)
	i = 1
	Do While i <= Len(s)
		out(n) = Mid$(s, i, 1)
		If (AscW(out(n)) And &HFC00&) = &HD800& And i < Len(s) Then
			If (AscW(Mid$(s, i + 1, 1)) And &HFC00&) = &HDC00& Then out(n) = Mid$(s, i, 2)
		End If
		i = i + Len(out(n))
		n = n + 1
	Loop
	If n > 0 And n < Len(s) Then ReDim Preserve out(0 To n - 1)
	StrLetters = out
End Function`,
	),
	StrSplit: P(
		[],
		`' A string split at a separator (s.split(sep)); an empty separator gives each character,
' and an empty string one item, where Split gives none.
Public Function StrSplit(ByVal s As String, Optional ByVal sep As Variant, Optional ByVal limit As Variant) As Variant
	Dim out As Variant, i As Long
	If IsMissing(sep) Then
		out = Array(s)
	ElseIf Len(sep) = 0 Then
		out = Array()
		If Len(s) > 0 Then
			ReDim out(0 To Len(s) - 1)
			For i = 1 To Len(s)
				out(i - 1) = Mid$(s, i, 1)
			Next
		End If
	ElseIf Len(s) = 0 Then
		out = Array("")
	Else
		out = Split(s, sep)
	End If
	If Not IsMissing(limit) Then
		If UBound(out) - LBound(out) + 1 > limit Then
			If limit <= 0 Then out = Array() Else ReDim Preserve out(LBound(out) To LBound(out) + limit - 1)
		End If
	End If
	StrSplit = out
End Function`,
	),
	Includes: P(
		['IndexOf'],
		`' Whether a string holds another, or an array holds a value (x.includes(v)).
Public Function Includes(ByRef x As Variant, ByVal v As Variant, Optional ByVal fromIndex As Variant) As Boolean
	Includes = IndexOf(x, v, fromIndex) >= 0
End Function`,
	),
	IndexOf: P(
		['ArrayIndexOf', 'StrIndexOf'],
		`' The position of a value in an array, or of a string in another (x.indexOf(v)), or -1.
Public Function IndexOf(ByRef x As Variant, ByVal v As Variant, Optional ByVal fromIndex As Variant) As Long
	If IsMissing(fromIndex) Then fromIndex = 0
	If IsArray(x) Then
		IndexOf = ArrayIndexOf(x, v, fromIndex)
	Else
		IndexOf = StrIndexOf(x, v, fromIndex)
	End If
End Function`,
	),
	LastIndexOf: P(
		['ArrayLastIndexOf', 'StrLastIndexOf', 'ToText'],
		`' A reverse search on a dynamic string or dense array, preserving a missing offset.
Public Function LastIndexOf(ByRef x As Variant, Optional ByVal v As Variant, Optional ByVal fromIndex As Variant) As Long
	If IsObject(x) Then Err.Raise 13
	If IsMissing(v) Then v = Empty
	If IsObject(fromIndex) Then
		If Not fromIndex Is Nothing Then Err.Raise 13
		fromIndex = 0
	ElseIf VarType(fromIndex) = vbBoolean Then
		If fromIndex Then fromIndex = 1 Else fromIndex = 0
	End If
	If IsArray(x) Then
		LastIndexOf = ArrayLastIndexOf(x, v, fromIndex)
	ElseIf VarType(x) = vbString Then
		If IsArray(v) Then Err.Raise 13
		If IsObject(v) Then
			If Not v Is Nothing Then Err.Raise 13
		End If
		LastIndexOf = StrLastIndexOf(x, ToText(v), fromIndex)
	Else
		Err.Raise 13
	End If
End Function`,
	),
	Slice: P(
		['ArraySlice', 'StrSlice'],
		`' Part of an array or a string (x.slice(start, end)).
Public Function Slice(ByRef x As Variant, Optional ByVal startAt As Variant, Optional ByVal endAt As Variant) As Variant
	If IsArray(x) Then Slice = ArraySlice(x, startAt, endAt) Else Slice = StrSlice(x, startAt, endAt)
End Function`,
	),
	Concat: P(
		['ArrayConcat', 'ArrayPush'],
		`' Arrays joined (xs.concat(ys)) or strings joined (s.concat(t)); an object is one item itself.
Public Function Concat(ByRef x As Variant, ParamArray parts() As Variant) As Variant
	Dim i As Long, out As Variant
	If IsArray(x) Then
		out = ArrayConcat(x)
		For i = LBound(parts) To UBound(parts)
			If IsArray(parts(i)) Or TypeName(parts(i)) = "Collection" Then
				out = ArrayConcat(out, parts(i))
			Else
				ArrayPush out, parts(i)
			End If
		Next
		Concat = out
	Else
		Concat = x
		For i = LBound(parts) To UBound(parts)
			Concat = Concat & parts(i)
		Next
	End If
End Function`,
	),
};
