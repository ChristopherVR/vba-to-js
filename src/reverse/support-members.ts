// The support module's members of values of which the program does not say what they are: an item of
// a Dictionary (an object literal), or a member of an object of a class.
import { P, type SupportProcedure } from './support-procedure';

export const MEMBER_PROCEDURES: Readonly<Record<string, SupportProcedure>> = {
	IsRecord: P(
		[],
		`' Whether an object keeps its members as items: a Dictionary, or a proxy of one.
Public Function IsRecord(ByVal value As Object) As Boolean
	IsRecord = TypeName(value) = "Dictionary" Or TypeName(value) Like "TsProxy*"
End Function`,
	),
	// (`legalNames` fills it in.)
	OwnName: P(
		[],
		`' The name that a member of a class has in VBA, where Visual Basic refuses the one of TypeScript.
Private Function OwnName(ByVal name As String) As String
	OwnName = name
End Function`,
	),
	ObjectOf: P(
		[],
		`' An object as a variable for objects takes it: Nothing for undefined or null.
Public Function ObjectOf(ByVal value As Variant) As Object
	If IsObject(value) Then Set ObjectOf = value
End Function`,
	),
	OrUndefined: P(
		[],
		`' An object as a value: undefined for one that is Nothing where the TypeScript has no null.
Public Function OrUndefined(ByVal value As Variant) As Variant
	If Not IsObject(value) Then
		OrUndefined = value
	ElseIf Not value Is Nothing Then
		Set OrUndefined = value
	End If
End Function`,
	),
	GivenOnly: P(
		[],
		`' The fields of an object without those of some names that it never got.
Public Function GivenOnly(ByVal fields As Object, ParamArray names() As Variant) As Object
	Dim name As Variant
	For Each name In names
		If IsEmpty(fields(name)) Then fields.Remove name
	Next
	Set GivenOnly = fields
End Function`,
	),
	ReadProperty: P(
		['LetAny', 'OwnName'],
		`' A member of an object of a class: Empty where the class has none of that name.
Private Function ReadProperty(ByVal value As Object, ByVal name As String) As Variant
	Dim number As Long
	Dim source As String
	Dim text As String
	On Error Resume Next
	LetAny ReadProperty, CallByName(value, OwnName(name), VbGet)
	number = Err.Number
	source = Err.Source
	text = Err.Description
	On Error GoTo 0
	If number <> 0 And number <> 438 Then Err.Raise number, source, text
End Function`,
	),
	PrivateField: P(
		['FieldsOf', 'LetAny'],
		`' A field that only the class itself can read, as the class gives it.
Private Function PrivateField(ByVal value As Object, ByVal name As String) As Variant
	Dim fields As Object
	Set fields = FieldsOf(value)
	If fields Is Nothing Then Exit Function
	If Not fields.Exists(name) Then Exit Function
	If VarType(fields(name)) = vbString Then If Left$(fields(name), 1) = vbNullChar Then Exit Function
	LetAny PrivateField, fields(name)
End Function`,
	),
	GetMember: P(
		['ArrayLength', 'DictGet', 'IsRecord', 'LetAny', 'ReadProperty'],
		`' value.name where the kind of the value is not known: Empty for a key that is not there.
Public Function GetMember(ByVal value As Variant, ByVal name As Variant) As Variant
	Dim out As Variant
	If IsObject(value) Then
		If value Is Nothing Then Err.Raise 91
		If IsRecord(value) Then
			If name = "size" And Not value.Exists(name) Then out = value.Count Else LetAny out, DictGet(value, name)
		Else
			LetAny out, ReadProperty(value, name)
		End If
	ElseIf IsEmpty(value) Or IsNull(value) Then
		Err.Raise 91
	ElseIf name = "length" Then
		If IsArray(value) Then out = ArrayLength(value) Else If VarType(value) = vbString Then out = Len(value)
	ElseIf Len(name) > 0 And Not name Like "*[!0-9]*" Then
		If IsArray(value) Then
			If CDbl(name) < ArrayLength(value) Then LetAny out, value(LBound(value) + name)
		ElseIf VarType(value) = vbString Then
			If CDbl(name) < Len(value) Then out = Mid$(value, name + 1, 1)
		End If
	End If
	If IsObject(out) Then Set GetMember = out Else GetMember = out
End Function`,
	),
	SetMember: P(
		['ArrayPut', 'ArrayResize', 'IsRecord', 'OwnName'],
		`' value.name = item where the kind of the value is not known.
Public Sub SetMember(ByRef value As Variant, ByVal name As Variant, ByVal item As Variant)
	If IsArray(value) Then
		If name = "length" Then ArrayResize value, item Else ArrayPut value, name, item
		Exit Sub
	End If
	If Not IsObject(value) Then Err.Raise 424
	If value Is Nothing Then Err.Raise 91
	If Not IsRecord(value) Then
		If IsObject(item) Then CallByName value, OwnName(name), VbSet, item Else CallByName value, OwnName(name), VbLet, item
	ElseIf IsObject(item) Then
		Set value(name) = item
	Else
		value(name) = item
	End If
End Sub`,
	),
	CollectionCall: P(
		['ArrayPush', 'DictDelete', 'DictGet', 'Entries', 'IsSetLike', 'LetAny', 'ValuesOf'],
		`' A method of a Map, a Set or an array where the kind of the value is not known.
Private Function CollectionCall(ByVal value As Variant, ByVal name As String, ByVal args As Variant) As Variant
	Dim out As Variant, key As Variant, items As Variant, i As Long
	If IsArray(value) Then
		out = Array()
		For i = LBound(value) To UBound(value)
			Select Case name
				Case "keys": ArrayPush out, i - LBound(value)
				Case "values": ArrayPush out, value(i)
				Case "entries": ArrayPush out, Array(i - LBound(value), value(i))
				Case "forEach": args(0).Apply value(i), i - LBound(value)
				Case Else: Err.Raise 438
			End Select
		Next
		If name <> "forEach" Then CollectionCall = out
		Exit Function
	End If
	Select Case name
		Case "has": CollectionCall = value.Exists(args(0))
		Case "get": LetAny out, DictGet(value, args(0))
		Case "set", "add"
			If name = "add" Then
				value(args(0)) = Empty
			ElseIf IsObject(args(1)) Then
				Set value(args(0)) = args(1)
			Else
				value(args(0)) = args(1)
			End If
			Set out = value
		Case "delete": CollectionCall = DictDelete(value, args(0))
		Case "clear": value.RemoveAll
		Case "keys": CollectionCall = value.Keys
		Case "values": CollectionCall = ValuesOf(value)
		Case "entries"
			If IsSetLike(value) Then
				out = Array()
				For Each key In value.Keys
					ArrayPush out, Array(key, key)
				Next
			Else
				out = Entries(value)
			End If
		Case "forEach"
			items = ValuesOf(value)
			For Each key In value.Keys
				args(0).Apply items(i), key
				i = i + 1
			Next
		Case Else: Err.Raise 438
	End Select
	If IsObject(out) Then
		Set CollectionCall = out
	ElseIf Not IsEmpty(out) Then
		CollectionCall = out
	End If
End Function`,
	),
	IsSetLike: P(
		[],
		`' Whether a Dictionary is a Set: its items are all Empty.
Private Function IsSetLike(ByVal d As Object) As Boolean
	Dim item As Variant
	For Each item In d.Items
		If Not IsEmpty(item) Then Exit Function
	Next
	IsSetLike = True
End Function`,
	),
	ItemAt: P(
		['ArrayAt', 'StrAt'],
		`' The item or the character at a position (u.at(i)) where the kind of the value is not known.
Public Function ItemAt(ByVal value As Variant, ByVal index As Variant) As Variant
	If VarType(value) = vbString Then
		ItemAt = StrAt(value, index)
	ElseIf IsObject(ArrayAt(value, index)) Then
		Set ItemAt = ArrayAt(value, index)
	Else
		ItemAt = ArrayAt(value, index)
	End If
End Function`,
	),
	AtOf: P(
		['CallMember', 'ItemAt', 'LetAny'],
		`' u.at(i) in a program with a method of that name: an object is asked for it.
Public Function AtOf(ByVal value As Variant, ByVal index As Variant) As Variant
	If IsObject(value) Then LetAny AtOf, CallMember(value, "at", index) Else LetAny AtOf, ItemAt(value, index)
End Function`,
	),
	ItemOf: P(
		['ArrayItem', 'GetMember', 'LetAny', 'StrAt', 'ToText'],
		`' An item of an array, an object or a text (u[i]) where the kind of the value is not known.
Public Function ItemOf(ByVal value As Variant, ByVal key As Variant) As Variant
	Dim out As Variant
	If TypeName(value) = "Dictionary" Then
		If value.Exists(key) Then
			LetAny out, value(key)
		ElseIf value.Exists(ToText(key)) Then
			LetAny out, value(ToText(key))
		End If
	ElseIf IsObject(value) Then
		LetAny out, GetMember(value, ToText(key))
	ElseIf VarType(value) = vbString Then
		If key >= 0 Then out = StrAt(value, key)
	Else
		LetAny out, ArrayItem(value, key)
	End If
	If IsObject(out) Then Set ItemOf = out Else ItemOf = out
End Function`,
	),
	FunctionFields: P(
		['IsFunction'],
		`' The properties that a function has of its own (counter.count), as a Dictionary.
Public Function FunctionFields(ByVal fn As Object) As Object
	If fn.Fields Is Nothing Then Set fn.Fields = CreateObject("Scripting.Dictionary")
	Set FunctionFields = fn.Fields
End Function`,
	),
	FunctionWith: P(
		['FunctionFields'],
		`' Object.assign(fn, { ... }): the function, with these properties.
Public Function FunctionWith(ByVal fn As Object, ParamArray given() As Variant) As Object
	Dim item As Variant, key As Variant
	For Each item In given
		For Each key In item.Keys
			If IsObject(item(key)) Then Set FunctionFields(fn)(key) = item(key) Else FunctionFields(fn)(key) = item(key)
		Next
	Next
	Set FunctionWith = fn
End Function`,
	),
	PlacesOf: P(
		['IsRecord'],
		`' The keys of a Map or a Set, or the indexes of an array.
Public Function PlacesOf(ByVal value As Variant) As Variant
	Dim out As Variant, i As Long
	If IsObject(value) Then
		If IsRecord(value) Then PlacesOf = value.Keys
		Exit Function
	End If
	out = value
	For i = LBound(out) To UBound(out)
		out(i) = i - LBound(out)
	Next
	PlacesOf = out
End Function`,
	),
	ValuesOf: P(
		['IsRecord', 'IsSetLike'],
		`' The values of a Map or a Set, where the value may be an array too.
Public Function ValuesOf(ByVal value As Variant) As Variant
	If Not IsObject(value) Then
		ValuesOf = value
	ElseIf Not IsRecord(value) Then
		Set ValuesOf = value
	ElseIf IsSetLike(value) Then
		ValuesOf = value.Keys
	Else
		ValuesOf = value.Items
	End If
End Function`,
	),
	Walked: P(
		['Entries', 'IsRecord', 'IsSetLike', 'StrLetters'],
		`' What for ... of and [...value] walk where the kind of the value is not known: the entries of a Map,
' the values of a Set, the characters of a text or the items of an array.
Public Function Walked(ByVal value As Variant) As Variant
	If VarType(value) = vbString Then
		Walked = StrLetters(value)
	ElseIf Not IsObject(value) Then
		Walked = value
	ElseIf value Is Nothing Then
		Err.Raise 91
	ElseIf Not IsRecord(value) Then
		Set Walked = value
	ElseIf IsSetLike(value) Then
		Walked = value.Keys
	Else
		Walked = Entries(value)
	End If
End Function`,
	),
	WalkedOrNone: P(
		['IsNullish', 'Walked'],
		`' The same for new Map(value) and new Set(value), which take undefined and null too.
Public Function WalkedOrNone(ByVal value As Variant) As Variant
	WalkedOrNone = Array()
	If IsNullish(value) Then Exit Function
	If IsObject(Walked(value)) Then Set WalkedOrNone = value Else WalkedOrNone = Walked(value)
End Function`,
	),
	WithThis: P(
		['LetAny'],
		`' A function that is called next, and leaves the object that is its this (f.call(self, x)).
Public Function WithThis(ByVal f As Variant, ByVal self As Variant) As Variant
	LetAny thisGiven, self
	If IsObject(f) Then Set WithThis = f Else WithThis = f
End Function`,
		['Private thisGiven As Variant'],
	),
	GivenThis: P(
		['LetAny'],
		`' The last argument of such a call.
Public Function GivenThis(ByVal value As Variant, ByVal self As Variant) As Variant
	LetAny thisGiven, self
	If IsObject(value) Then Set GivenThis = value Else GivenThis = value
End Function`,
		['Private thisGiven As Variant'],
	),
	ThisTaken: P(
		[],
		`' The object that the call of a function has left for it.
Public Function ThisTaken() As Variant
	If IsObject(thisGiven) Then Set ThisTaken = thisGiven Else ThisTaken = thisGiven
	thisGiven = Empty
End Function`,
		['Private thisGiven As Variant'],
	),
	CallMemberAll: P(
		['CallMember', 'LetAny'],
		`' value.name(...given), with the arguments as one array.
Public Function CallMemberAll(ByVal value As Variant, ByVal name As String, ByVal given As Variant) As Variant
	Dim out As Variant
	Select Case UBound(given)
		Case -1: LetAny out, CallMember(value, name)
		Case 0: LetAny out, CallMember(value, name, given(0))
		Case 1: LetAny out, CallMember(value, name, given(0), given(1))
		Case 2: LetAny out, CallMember(value, name, given(0), given(1), given(2))
		Case 3: LetAny out, CallMember(value, name, given(0), given(1), given(2), given(3))
		Case 4: LetAny out, CallMember(value, name, given(0), given(1), given(2), given(3), given(4))
		Case 5: LetAny out, CallMember(value, name, given(0), given(1), given(2), given(3), given(4), given(5))
		Case Else: Err.Raise 5, , "A call by name takes at most 6 arguments"
	End Select
	If IsObject(out) Then Set CallMemberAll = out Else CallMemberAll = out
End Function`,
	),
	CallMember: P(
		['CollectionCall', 'DictGet', 'GetMember', 'IsFunction', 'IsRecord', 'LetAny', 'OwnName'],
		`' value.name(args) where the kind of the value is not known: a function that a Dictionary holds, or
' a method, also one of a Map, a Set or an array.
Public Function CallMember(ByVal value As Variant, ByVal name As String, ParamArray args() As Variant) As Variant
	Dim out As Variant, target As Object, method As String, given As Variant
	given = args
	If IsArray(value) Then
		LetAny out, CollectionCall(value, name, given)
		If IsObject(out) Then Set CallMember = out Else CallMember = out
		Exit Function
	End If
	If Not IsObject(value) Then Err.Raise 424
	If value Is Nothing Then Err.Raise 91
	Set target = value
	method = name
	If IsRecord(value) Then
		' (A Set may hold the text "add", and a Map may have a key "get".)
		If Not IsFunction(DictGet(value, name)) Then
			LetAny out, CollectionCall(value, name, given)
			If IsObject(out) Then Set CallMember = out Else CallMember = out
			Exit Function
		End If
		Set target = GetMember(value, name)
		method = "Apply"
	End If
	Select Case UBound(args)
		Case -1: LetAny out, CallByName(target, OwnName(method), VbMethod)
		Case 0: LetAny out, CallByName(target, OwnName(method), VbMethod, args(0))
		Case 1: LetAny out, CallByName(target, OwnName(method), VbMethod, args(0), args(1))
		Case 2: LetAny out, CallByName(target, OwnName(method), VbMethod, args(0), args(1), args(2))
		Case 3: LetAny out, CallByName(target, OwnName(method), VbMethod, args(0), args(1), args(2), args(3))
		Case 4: LetAny out, CallByName(target, OwnName(method), VbMethod, args(0), args(1), args(2), args(3), args(4))
		Case 5: LetAny out, CallByName(target, OwnName(method), VbMethod, args(0), args(1), args(2), args(3), args(4), args(5))
		Case Else: Err.Raise 5, , "A call by name takes at most 6 arguments"
	End Select
	If IsObject(out) Then Set CallMember = out Else CallMember = out
End Function`,
	),
};

/** `GetMember` where the keys of an object of a class are listed: its private fields are read too. */
export function membersWithPrivate(): Record<'GetMember', SupportProcedure> {
	const p = MEMBER_PROCEDURES['GetMember'] as SupportProcedure;
	const read = '\t\t\tLetAny out, ReadProperty(value, name)';
	return {
		GetMember: {
			...p,
			uses: [...p.uses, 'PrivateField'],
			lines: p.lines.flatMap((l) =>
				l === read ? [l, '\t\t\tIf IsEmpty(out) Then LetAny out, PrivateField(value, name)'] : [l],
			),
		},
	};
}
