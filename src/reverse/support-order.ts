// The order of an object's keys. TypeScript lists the keys that are whole numbers first, the lowest
// before the others, and the rest as they were added. A Dictionary only knows the latter, so a
// program whose objects may have such keys (key-order.ts) asks for them in order.
import { JSON_PROCEDURES } from './support-json';
import { JSON_VALUE_PROCEDURES } from './support-json-values';
import { P, type SupportProcedure } from './support-procedure';
import { SHOW_PROCEDURES } from './support-show';
import { VALUE_PROCEDURES } from './support-values';

type Procedures = Readonly<Record<string, SupportProcedure>>;

/** `FieldsOf` for a program whose object literals have getters, which are read. */
export const fieldsWithGetters = (): SupportProcedure =>
	P(
		['ShowFields', 'IsRecord', 'OwnName'],
		`' The fields of an object of a class, as the Dictionary an object literal would be.
Public Function FieldsOf(ByVal value As Object) As Object
	Dim label As String, key As Variant, item As Variant, out As Object
	If IsRecord(value) Then
		Set FieldsOf = value
		Exit Function
	End If
	Set out = ShowFields(value, label)
	Set FieldsOf = out
	If out Is Nothing Then Exit Function
	For Each key In out.Keys
		If VarType(out(key)) = vbString Then
			If out(key) Like vbNullChar & "[[]Getter*" Then
				item = Array(CallByName(value, OwnName(key), VbGet))
				If IsObject(item(0)) Then Set out(key) = item(0) Else out(key) = item(0)
			End If
		End If
	Next
End Function`,
	);

export const ORDER_PROCEDURES: Procedures = {
	FieldsOfAny: P(
		['FieldsOf'],
		`' The fields of a value that may be an object of a class, as a Dictionary; any other value as it is.
Public Function FieldsOfAny(ByVal value As Variant) As Variant
	If Not IsObject(value) Then
		FieldsOfAny = value
	ElseIf value Is Nothing Then
		FieldsOfAny = Null
	Else
		Set FieldsOfAny = FieldsOf(value)
	End If
End Function`,
	),
	CopiedFields: P(
		['FieldsOfAny', 'MethodOf'],
		`' FieldsOfAny for a copy: the functions of an object are values that call them on that object.
Public Function CopiedFields(ByVal value As Variant) As Variant
	Dim out As Variant, key As Variant
	If Not IsObject(value) Then
		CopiedFields = FieldsOfAny(value)
		Exit Function
	End If
	Set out = FieldsOfAny(value)
	Set CopiedFields = out
	If out Is value Or out Is Nothing Then Exit Function
	For Each key In out.Keys
		If VarType(out(key)) = vbString Then
			If out(key) Like vbNullChar & "[[]Function*" Then Set out(key) = MethodOf(value, key)
		End If
	Next
End Function`,
	),
	FieldsOf: P(
		['ShowFields', 'IsRecord'],
		`' The fields of an object of a class, as the Dictionary an object literal would be.
Public Function FieldsOf(ByVal value As Object) As Object
	Dim label As String
	If IsRecord(value) Then Set FieldsOf = value Else Set FieldsOf = ShowFields(value, label)
End Function`,
	),
	AssignAny: P(
		['SetMember'],
		`' Stores the items of each source into an object of any kind (Object.assign).
Public Function AssignAny(ByVal target As Object, ParamArray sources() As Variant) As Object
	Dim i As Long, key As Variant
	For i = LBound(sources) To UBound(sources)
		If IsObject(sources(i)) Then
			If Not sources(i) Is Nothing Then
				For Each key In sources(i).Keys
					SetMember target, key, sources(i)(key)
				Next
			End If
		End If
	Next
	Set AssignAny = target
End Function`,
	),
	AssignFields: P(
		['FieldsOf', 'OwnName'],
		`' Stores the items of each source into the members of an object of a class (Object.assign).
Public Function AssignFields(ByVal target As Object, ParamArray sources() As Variant) As Object
	Dim i As Long, key As Variant, source As Object
	Set AssignFields = target
	For i = LBound(sources) To UBound(sources)
		Set source = Nothing
		If IsObject(sources(i)) Then Set source = sources(i)
		If Not source Is Nothing Then
			Set source = FieldsOf(source)
			For Each key In source.Keys
				If IsObject(source(key)) Then
					CallByName target, OwnName(key), VbSet, source(key)
				Else
					CallByName target, OwnName(key), VbLet, source(key)
				End If
			Next
		End If
	Next
End Function`,
	),
	// (`hasMember` fills it in.)
	HasKey: P(
		['ArrayLength', 'FieldsOf', 'ToText'],
		`' Whether an object or an array of any kind has a key of its own (o.hasOwnProperty(key)).
Public Function HasKey(ByVal value As Variant, ByVal key As Variant) As Boolean
	Dim fields As Object
	If IsArray(value) Then
		If IsNumeric(key) Then HasKey = key >= 0 And key < ArrayLength(value) Else HasKey = (key = "length")
	ElseIf IsObject(value) Then
		Set fields = FieldsOf(value)
		If Not fields Is Nothing Then HasKey = fields.Exists(key) Or fields.Exists(ToText(key))
	End If
End Function`,
	),
	// (A program whose classes have a `valueOf` gives the text: `substitutes/value-of.ts`.)
	OwnValue: P(
		[],
		`' What an operation takes of a value.
Public Function OwnValue(ByVal value As Variant) As Variant
	If IsObject(value) Then Set OwnValue = value Else OwnValue = value
End Function`,
	),
	HasMember: P(
		[],
		`' Whether an object has a member of this name (key in value).
Public Function HasMember(ByVal value As Variant, ByVal key As String) As Boolean
End Function`,
	),
	IsWholeKey: P(
		[],
		`' Whether a key is the text of a whole number, as an array's index is.
Private Function IsWholeKey(ByVal key As Variant) As Boolean
	If VarType(key) <> vbString Then Exit Function
	If Len(key) = 0 Or Len(key) > 10 Or key Like "*[!0-9]*" Then Exit Function
	If Len(key) > 1 And Left$(key, 1) = "0" Then Exit Function
	IsWholeKey = CDbl(key) < 4294967295#
End Function`,
	),
	KeysInOrder: P(
		['IsWholeKey'],
		`' The keys of an object as TypeScript lists them: whole numbers first, in order, then the others.
Public Function KeysInOrder(ByVal d As Object, Optional ByVal isMap As Boolean) As Variant
	Dim keys As Variant, out() As Variant, i As Long, at As Long, whole As Long, rest As Long
	keys = d.Keys
	KeysInOrder = keys
	If isMap Or d.Count = 0 Then Exit Function
	For i = 0 To UBound(keys)
		If IsWholeKey(keys(i)) Then rest = rest + 1
	Next
	If rest = 0 Then Exit Function
	ReDim out(0 To UBound(keys))
	For i = 0 To UBound(keys)
		If IsWholeKey(keys(i)) Then
			at = whole
			Do While at > 0
				If CDbl(out(at - 1)) < CDbl(keys(i)) Then Exit Do
				out(at) = out(at - 1)
				at = at - 1
			Loop
			out(at) = keys(i)
			whole = whole + 1
		Else
			out(rest) = keys(i)
			rest = rest + 1
		End If
	Next
	KeysInOrder = out
End Function`,
	),
	ItemsInOrder: P(
		['KeysInOrder'],
		`' The values of an object in the order of its keys (Object.values(o)).
Public Function ItemsInOrder(ByVal d As Object) As Variant
	Dim out As Variant, i As Long
	out = KeysInOrder(d)
	For i = 0 To UBound(out)
		If IsObject(d(out(i))) Then Set out(i) = d(out(i)) Else out(i) = d(out(i))
	Next
	ItemsInOrder = out
End Function`,
	),
	EntriesInOrder: P(
		['KeysInOrder'],
		`' The items of an object as an array of Array(key, value) pairs (Object.entries(o)).
Public Function EntriesInOrder(ByVal d As Object) As Variant
	Dim out As Variant, i As Long
	out = KeysInOrder(d)
	For i = 0 To UBound(out)
		out(i) = Array(out(i), d(out(i)))
	Next
	EntriesInOrder = out
End Function`,
	),
};

/** The procedures that list the keys of an object, and how each asks for them. */
const LISTING: readonly (readonly [Procedures, string, string, string])[] = [
	[JSON_PROCEDURES, 'JsonText', 'value.Keys', 'KeysInOrder(value)'],
	[JSON_VALUE_PROCEDURES, 'JsonReplaced', 'held(0).Keys', 'KeysInOrder(held(0))'],
	[JSON_VALUE_PROCEDURES, 'JsonRevived', 'value.Keys', 'KeysInOrder(value)'],
	[SHOW_PROCEDURES, 'ShowValue', 'fields.Keys', 'KeysInOrder(fields, kind <> "")'],
	[VALUE_PROCEDURES, 'KeysOf', 'value.Keys', 'KeysInOrder(value)'],
];

/** Those procedures for a program whose objects may have whole numbers as keys. */
export const inKeyOrder = (): Procedures =>
	Object.fromEntries(
		LISTING.map(([from, name, keys, ordered]) => {
			const p = from[name] as SupportProcedure;
			const lines = p.lines.map((l) => l.replace(keys, ordered));
			return [name, { ...p, uses: [...p.uses, 'KeysInOrder'], lines }];
		}),
	);
