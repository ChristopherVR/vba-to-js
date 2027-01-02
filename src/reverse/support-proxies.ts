// The support module's part of a proxy (substitutes/proxies.ts): how one is made, and the procedures
// that read a Dictionary as they are written in a project with proxies.
import { JSON_PROCEDURES } from './support-json';
import { JSON_VALUE_PROCEDURES } from './support-json-values';
import { P, type SupportProcedure } from './support-procedure';

/** A procedure that treats what it names as a Dictionary where it is a proxy too. */
const asDictionary = (p: SupportProcedure | undefined, name: string): SupportProcedure => {
	const { lines = [], ...rest } = p ?? { uses: [] };
	const test = `If TypeName(${name}) <> "Dictionary"`;
	return {
		...rest,
		lines: lines.map((l) => l.replace(test, `${test} And Not TypeName(${name}) Like "TsProxy*"`)),
	} as SupportProcedure;
};

/**
 * Procedures that take the place of the ordinary ones: those ask whether a key is there before they
 * read it, which would run the `has` trap of a proxy.
 */
export const FOR_PROXIES: Readonly<Record<string, SupportProcedure>> = {
	// (What a proxy lists and reads is what JSON has of it.)
	JsonText: asDictionary(JSON_PROCEDURES.JsonText, 'value'),
	JsonStoreAt: asDictionary(JSON_VALUE_PROCEDURES.JsonStoreAt, 'target'),
	HasKey: P(
		['ArrayLength', 'FieldsOf', 'ToText'],
		`' Whether an object or an array of any kind has a key of its own (o.hasOwnProperty(key)).
Public Function HasKey(ByVal value As Variant, ByVal key As Variant) As Boolean
	Dim fields As Object
	If IsArray(value) Then
		If IsNumeric(key) Then HasKey = key >= 0 And key < ArrayLength(value) Else HasKey = (key = "length")
	ElseIf TypeName(value) Like "TsProxy*" Then
		HasKey = HasKey(value.Target, key)
	ElseIf IsObject(value) Then
		Set fields = FieldsOf(value)
		If Not fields Is Nothing Then HasKey = fields.Exists(key) Or fields.Exists(ToText(key))
	End If
End Function`,
	),
	DictGet: P(
		['LetAny'],
		`' The value of a key of a Dictionary (m.get(k)), or Empty without adding the key.
Public Function DictGet(ByVal d As Object, ByVal key As Variant) As Variant
	Dim value As Variant
	If TypeName(d) = "Dictionary" Then
		If Not d.Exists(key) Then Exit Function
	End If
	LetAny value, d.Item(key)
	If IsObject(value) Then Set DictGet = value Else DictGet = value
End Function`,
	),
	DictDelete: P(
		[],
		`' Removes a key of a Dictionary (m.delete(k)); whether it was there.
Public Function DictDelete(ByVal d As Object, ByVal key As Variant) As Boolean
	If TypeName(d) = "Dictionary" Then
		If Not d.Exists(key) Then Exit Function
	End If
	d.Remove key
	DictDelete = True
End Function`,
	),
	AssignObject: P(
		['LetAny'],
		`' Copies the items of each source Dictionary into the target (Object.assign(target, ...sources)).
Public Function AssignObject(ByVal target As Object, ParamArray sources() As Variant) As Object
	Dim i As Long, key As Variant, value As Variant
	For i = LBound(sources) To UBound(sources)
		If IsObject(sources(i)) Then
			If Not sources(i) Is Nothing Then
				For Each key In sources(i).Keys
					LetAny value, sources(i).Item(key)
					If IsObject(value) Then Set target(key) = value Else target(key) = value
				Next
			End If
		End If
	Next
	Set AssignObject = target
End Function`,
	),
};

export const PROXY_PROCEDURES: Readonly<Record<string, SupportProcedure>> = {
	ReflectSet: P(
		[],
		`' Reflect.set(o, key, value) as a value: stores it and gives True.
Public Function ReflectSet(ByVal o As Object, ByVal key As Variant, ByVal value As Variant) As Boolean
	If TypeName(o) <> "Dictionary" And Not TypeName(o) Like "TsProxy*" Then
		If IsObject(value) Then CallByName o, key, VbSet, value Else CallByName o, key, VbLet, value
	ElseIf IsObject(value) Then
		Set o(key) = value
	Else
		o(key) = value
	End If
	ReflectSet = True
End Function`,
	),
	ReflectDelete: P(
		['DictDelete'],
		`' Reflect.deleteProperty(o, key) as a value: True, also for a key that is not there.
Public Function ReflectDelete(ByVal o As Object, ByVal key As Variant) As Boolean
	DictDelete o, key
	ReflectDelete = True
End Function`,
	),
	ProxyNew: P(
		[],
		`' new Proxy(target, handler): the object of the class given, with the functions of the handler.
Public Function ProxyNew(ByVal p As Object, ByVal target As Object, ByVal onGet As Object, ByVal onSet As Object, ByVal onHas As Object, ByVal onDelete As Object, ByVal onKeys As Object) As Object
	Set p.Target = target
	Set p.OnGet = onGet
	Set p.OnSet = onSet
	Set p.OnHas = onHas
	Set p.OnDelete = onDelete
	Set p.OnKeys = onKeys
	Set ProxyNew = p
End Function`,
	),
};
