// The support module's value procedures (see support.ts): TypeScript's view of a value
// (nullish, truthy, typeof, as text), objects and Maps as Scripting.Dictionary objects, and
// function values.
import { P, type SupportProcedure } from './support-procedure';

export const VALUE_PROCEDURES: Readonly<Record<string, SupportProcedure>> = {
	IsNullish: P(
		[],
		`' Whether a value is TypeScript's undefined or null: Empty, Null or Nothing.
Public Function IsNullish(ByVal value As Variant) As Boolean
	If IsObject(value) Then
		IsNullish = value Is Nothing
	Else
		IsNullish = IsEmpty(value) Or IsNull(value)
	End If
End Function`,
	),
	IsNullValue: P(
		[],
		`' Whether a value is TypeScript's null: Null or Nothing. Empty is undefined.
Public Function IsNullValue(ByVal value As Variant) As Boolean
	If IsObject(value) Then IsNullValue = value Is Nothing Else IsNullValue = IsNull(value)
End Function`,
	),
	IsTruthy: P(
		[],
		`' Whether TypeScript treats a value as true: not Empty, Null, Nothing, False, 0 or "".
Public Function IsTruthy(ByVal value As Variant) As Boolean
	If IsObject(value) Then
		IsTruthy = Not value Is Nothing
	ElseIf IsArray(value) Then
		IsTruthy = True
	ElseIf IsEmpty(value) Or IsNull(value) Then
		IsTruthy = False
	ElseIf VarType(value) = vbString Then
		IsTruthy = Len(value) > 0
	Else
		IsTruthy = value <> 0
	End If
End Function`,
	),
	IsInstance: P(
		[],
		`' Whether a value is an object of one of the classes named (instanceof a class others extend).
Public Function IsInstance(ByVal value As Variant, ParamArray classes() As Variant) As Boolean
	Dim i As Long
	For i = LBound(classes) To UBound(classes)
		If TypeName(value) = classes(i) Then IsInstance = True
	Next
End Function`,
	),
	LetAny: P(
		[],
		`' Stores a value of any kind: with Set when it is an object.
Public Sub LetAny(ByRef target As Variant, ByVal value As Variant)
	If IsObject(value) Then
		Set target = value
	Else
		target = value
	End If
End Sub`,
	),
	NewObject: P(
		[],
		`' A Scripting.Dictionary holding the key and value pairs given ({ a: 1, b: 2 }, new Map(...)).
Public Function NewObject(ParamArray pairs() As Variant) As Object
	Dim d As Object, i As Long
	Set d = CreateObject("Scripting.Dictionary")
	For i = LBound(pairs) To UBound(pairs) - 1 Step 2
		If IsObject(pairs(i + 1)) Then
			Set d(pairs(i)) = pairs(i + 1)
		Else
			d(pairs(i)) = pairs(i + 1)
		End If
	Next
	Set NewObject = d
End Function`,
	),
	NewSet: P(
		['IsNullish'],
		`' A Scripting.Dictionary whose keys are the items given (new Set(items)).
Public Function NewSet(Optional ByVal items As Variant) As Object
	Dim d As Object, item As Variant
	Set d = CreateObject("Scripting.Dictionary")
	If Not IsMissing(items) Then
		If IsNullish(items) Then items = Array()
		For Each item In items
			d(item) = Empty
		Next
	End If
	Set NewSet = d
End Function`,
	),
	DictGet: P(
		[],
		`' The value of a key of a Dictionary (m.get(k)), or Empty without adding the key.
Public Function DictGet(ByVal d As Object, ByVal key As Variant) As Variant
	If Not d.Exists(key) Then Exit Function
	If IsObject(d(key)) Then
		Set DictGet = d(key)
	Else
		DictGet = d(key)
	End If
End Function`,
	),
	DictDelete: P(
		[],
		`' Removes a key of a Dictionary (m.delete(k)); whether it was there.
Public Function DictDelete(ByVal d As Object, ByVal key As Variant) As Boolean
	If Not d.Exists(key) Then Exit Function
	d.Remove key
	DictDelete = True
End Function`,
	),
	FromEntries: P(
		[],
		`' Builds a Scripting.Dictionary from an array of [key, value] pairs (Object.fromEntries).
Public Function FromEntries(ByVal pairs As Variant) As Object
	Dim d As Object, pair As Variant, lo As Long
	Set d = CreateObject("Scripting.Dictionary")
	Set FromEntries = d
	If TypeName(pairs) = "Dictionary" Then
		For Each pair In pairs.Keys
			If IsObject(pairs(pair)) Then Set d(CStr(pair)) = pairs(pair) Else d(CStr(pair)) = pairs(pair)
		Next
		Exit Function
	End If
	For Each pair In pairs
		lo = LBound(pair)
		If IsObject(pair(lo + 1)) Then
			Set d(CStr(pair(lo))) = pair(lo + 1)
		Else
			d(CStr(pair(lo))) = pair(lo + 1)
		End If
	Next
End Function`,
	),
	TypeOfValue: P(
		[],
		`' What TypeScript's typeof gives for a value.
Public Function TypeOfValue(ByVal value As Variant) As String
	If IsObject(value) Then
		TypeOfValue = "object"
	ElseIf IsArray(value) Or IsNull(value) Then
		TypeOfValue = "object"
	Else
		Select Case VarType(value)
			Case vbEmpty
				TypeOfValue = "undefined"
			Case vbString
				TypeOfValue = "string"
			Case vbBoolean
				TypeOfValue = "boolean"
			Case vbByte, vbInteger, vbLong, vbSingle, vbDouble, vbCurrency
				TypeOfValue = "number"
			Case vbDecimal
				TypeOfValue = "bigint"
			Case Else
				TypeOfValue = "object"
		End Select
	End If
End Function`,
	),
	ToText: P(
		[],
		`' A value as text, as TypeScript writes it: true and false, undefined and null, an array's items
' joined by commas, [object Object] for an object.
Public Function ToText(ByVal value As Variant) As String
	Dim i As Long
	If IsObject(value) Then
		If value Is Nothing Then ToText = "null" Else ToText = "[object Object]"
	ElseIf IsArray(value) Then
		For i = LBound(value) To UBound(value)
			If i > LBound(value) Then ToText = ToText & ","
			If IsObject(value(i)) Then
				If Not value(i) Is Nothing Then ToText = ToText & ToText(value(i))
			ElseIf Not IsEmpty(value(i)) And Not IsNull(value(i)) Then
				ToText = ToText & ToText(value(i))
			End If
		Next
	ElseIf IsEmpty(value) Then
		ToText = "undefined"
	ElseIf IsNull(value) Then
		ToText = "null"
	ElseIf VarType(value) = vbBoolean Then
		If value Then ToText = "true" Else ToText = "false"
	ElseIf VarType(value) = vbDouble Then
		If Abs(value) >= 1.7976931348623E+308 Then ToText = IIf(value < 0, "-Infinity", "Infinity") Else ToText = CStr(value)
	Else
		ToText = CStr(value)
	End If
End Function`,
	),
	JoinText: P(
		['ToText'],
		`' The items of an array as one text; null and undefined give none.
Public Function JoinText(ByVal items As Variant, ByVal separator As String) As String
	Dim i As Long
	For i = LBound(items) To UBound(items)
		If i > LBound(items) Then JoinText = JoinText & separator
		If IsObject(items(i)) Then
			If Not items(i) Is Nothing Then JoinText = JoinText & ToText(items(i))
		ElseIf Not IsEmpty(items(i)) And Not IsNull(items(i)) Then
			JoinText = JoinText & ToText(items(i))
		End If
	Next
End Function`,
	),
	IsFinite: P(
		[],
		`' Whether a value is a number (Number.isFinite(x)) other than the largest, which stands for Infinity.
Public Function IsFinite(ByVal value As Variant) As Boolean
	If IsNumeric(value) And VarType(value) <> vbString And VarType(value) <> vbBoolean And Not IsEmpty(value) Then IsFinite = Abs(value) < 1.79769313486231E+308
End Function`,
	),
	IsInteger: P(
		[],
		`' Whether a value is a whole number (Number.isInteger(x)), which the largest, for Infinity, is not.
Public Function IsInteger(ByVal value As Variant) As Boolean
	If IsNumeric(value) And VarType(value) <> vbString And VarType(value) <> vbBoolean Then IsInteger = (value = Int(value) And Abs(value) < 1.79769313486231E+308)
End Function`,
	),
	MakeFunction: P(
		[],
		`' A function value: the object (of a module's Fn class) set to call procedure id with its environment.
Public Function MakeFunction(ByVal fn As Object, ByVal id As Long, ByVal env As Object, Optional ByVal self As Object = Nothing) As Object
	fn.Id = id
	Set fn.Env = env
	If Not self Is Nothing Then Set fn.Self = self
	Set MakeFunction = fn
End Function`,
	),
	NamedFunction: P(
		['MakeFunction'],
		`' The function value of a procedure: the one made first, so that a function equals itself.
Public Function NamedFunction(ByVal fn As Object, ByVal id As Long, ByVal name As String) As Object
	Static made As Collection
	Dim item As Variant
	If made Is Nothing Then Set made = New Collection
	For Each item In made
		If item(0) = name Then
			Set NamedFunction = item(1)
			Exit Function
		End If
	Next
	Set NamedFunction = MakeFunction(fn, id, Nothing)
	made.Add Array(name, fn)
End Function`,
	),
	FunctionLength: P(
		[],
		`' How many arguments a function asks for: f.length.
Public Function FunctionLength(ByVal fn As Object) As Long
	FunctionLength = fn.Length
End Function`,
	),
	LengthOfAny: P(
		['FunctionLength', 'IsFunction', 'Length'],
		`' value.length of what may be a function.
Public Function LengthOfAny(ByVal value As Variant) As Long
	If IsFunction(value) Then LengthOfAny = FunctionLength(value) Else LengthOfAny = Length(value)
End Function`,
	),
	FunctionName: P(
		[],
		`' The name of a function in the TypeScript: f.name.
Public Function FunctionName(ByVal fn As Object) As String
	FunctionName = fn.Name
End Function`,
	),
	IsFunction: P(
		[],
		`' Whether a value is a function value.
Public Function IsFunction(ByVal value As Variant) As Boolean
End Function`,
	),
	Prop: P(
		['LetAny', 'ReadProperty'],
		`' A property of an object read by name: a Dictionary's item, or an object's property.
Public Function Prop(ByVal o As Object, ByVal name As String) As Variant
	If TypeName(o) = "Dictionary" Then
		If o.Exists(name) Then
			If IsObject(o(name)) Then Set Prop = o(name) Else Prop = o(name)
		End If
	Else
		LetAny Prop, ReadProperty(o, name)
	End If
End Function`,
	),
	KeysOf: P(
		['ArrayLength'],
		`' The keys for ... in walks: a Dictionary's keys, or an array's indexes as text.
Public Function KeysOf(ByVal value As Variant) As Variant
	Dim out As Variant, i As Long
	If IsObject(value) Then
		KeysOf = value.Keys
	ElseIf IsArray(value) Then
		out = Array()
		If ArrayLength(value) > 0 Then
			ReDim out(0 To ArrayLength(value) - 1)
			For i = 0 To UBound(out)
				out(i) = CStr(i)
			Next
		End If
		KeysOf = out
	Else
		KeysOf = Array()
	End If
End Function`,
	),
	ItemsOfAny: P(
		['KeysOf'],
		`' The values of an object, or the items of an array (Object.values(o)).
Public Function ItemsOfAny(ByVal value As Variant) As Variant
	Dim out As Variant, i As Long
	If IsArray(value) Then
		ItemsOfAny = value
		Exit Function
	End If
	out = KeysOf(value)
	For i = 0 To UBound(out)
		If IsObject(value(out(i))) Then Set out(i) = value(out(i)) Else out(i) = value(out(i))
	Next
	ItemsOfAny = out
End Function`,
	),
	EntriesOfAny: P(
		['ItemsOfAny', 'KeysOf'],
		`' The Array(key, value) pairs of an object or of an array (Object.entries(o)).
Public Function EntriesOfAny(ByVal value As Variant) As Variant
	Dim out As Variant, items As Variant, i As Long
	out = KeysOf(value)
	items = ItemsOfAny(value)
	For i = 0 To UBound(out)
		out(i) = Array(out(i), items(LBound(items) + i))
	Next
	EntriesOfAny = out
End Function`,
	),
	ItemsOf: P(
		['ArrayPush'],
		`' What For Each walks in a value, as an array.
Public Function ItemsOf(ByVal value As Variant) As Variant
	Dim out As Variant, item As Variant
	If IsArray(value) Then
		ItemsOf = value
		Exit Function
	End If
	out = Array()
	For Each item In value
		ArrayPush out, item
	Next
	ItemsOf = out
End Function`,
	),
	MergeObjects: P(
		['AssignObject'],
		`' A new Dictionary with the items of each given Dictionary in turn ({ ...a, ...b }).
Public Function MergeObjects(ParamArray parts() As Variant) As Object
	Dim out As Object, i As Long
	Set out = CreateObject("Scripting.Dictionary")
	For i = LBound(parts) To UBound(parts)
		AssignObject out, parts(i)
	Next
	Set MergeObjects = out
End Function`,
	),
	AssignObject: P(
		[],
		`' Copies the items of each source Dictionary into the target (Object.assign(target, ...sources)).
Public Function AssignObject(ByVal target As Object, ParamArray sources() As Variant) As Object
	Dim i As Long, key As Variant
	For i = LBound(sources) To UBound(sources)
		If IsObject(sources(i)) Then
			If Not sources(i) Is Nothing Then
				For Each key In sources(i).Keys
					If IsObject(sources(i)(key)) Then Set target(key) = sources(i)(key) Else target(key) = sources(i)(key)
				Next
			End If
		End If
	Next
	Set AssignObject = target
End Function`,
	),
	ObjectWithout: P(
		[],
		`' A copy of a Dictionary without the keys given (const { a, ...rest } = o).
Public Function ObjectWithout(ByVal o As Object, ParamArray keys() As Variant) As Object
	Dim out As Object, key As Variant, i As Long, skip As Boolean
	Set out = CreateObject("Scripting.Dictionary")
	For Each key In o.Keys
		skip = False
		For i = LBound(keys) To UBound(keys)
			If key = keys(i) Then skip = True
		Next
		If Not skip Then
			If IsObject(o(key)) Then Set out(key) = o(key) Else out(key) = o(key)
		End If
	Next
	Set ObjectWithout = out
End Function`,
	),
	MapFromEntries: P(
		['IsNullish'],
		`' A Dictionary from an array of Array(key, value) pairs (new Map(entries)).
Public Function MapFromEntries(ByVal entries As Variant) As Object
	Dim out As Object, pair As Variant
	Set out = CreateObject("Scripting.Dictionary")
	Set MapFromEntries = out
	If IsNullish(entries) Then Exit Function
	For Each pair In entries
		If IsObject(pair(LBound(pair) + 1)) Then
			Set out(pair(LBound(pair))) = pair(LBound(pair) + 1)
		Else
			out(pair(LBound(pair))) = pair(LBound(pair) + 1)
		End If
	Next
End Function`,
	),
	SetEntries: P(
		['ArrayPush'],
		`' The values of a Set as Array(value, value) pairs (s.entries()).
Public Function SetEntries(ByVal d As Object) As Variant
	Dim out As Variant, key As Variant
	out = Array()
	For Each key In d.Keys
		ArrayPush out, Array(key, key)
	Next
	SetEntries = out
End Function`,
	),
	Entries: P(
		['ArrayPush'],
		`' A Dictionary's items as an array of Array(key, value) pairs (Object.entries(o), m.entries()).
Public Function Entries(ByVal d As Object) As Variant
	Dim out As Variant, key As Variant
	out = Array()
	For Each key In d.Keys
		ArrayPush out, Array(key, d(key))
	Next
	Entries = out
End Function`,
	),
};

/** `ToText` and `JoinText` in a program whose objects may have a toString of their own. */
export function textsOfObjects(): Record<'ToText' | 'JoinText', SupportProcedure> {
	const made = (name: 'ToText' | 'JoinText'): SupportProcedure => {
		const p = VALUE_PROCEDURES[name] as SupportProcedure;
		return {
			...p,
			uses: [...p.uses, 'ObjectText'],
			lines: p.lines.map((l) => l.replace(/& ToText\((value|items)\(i\)\)/, '& ObjectText($1(i))')),
		};
	};
	return { ToText: made('ToText'), JoinText: made('JoinText') };
}

/** `typeof` for a program that lists the methods of an object, which are marked texts there. */
export function typeOfMarks(): Record<'TypeOfValue', SupportProcedure> {
	const p = VALUE_PROCEDURES['TypeOfValue'] as SupportProcedure;
	return {
		TypeOfValue: {
			...p,
			lines: p.lines.flatMap((l) =>
				l === '\t\t\t\tTypeOfValue = "string"'
					? [l, '\t\t\t\tIf value Like vbNullChar & "[[]Function*" Then TypeOfValue = "function"']
					: [l],
			),
		},
	};
}
