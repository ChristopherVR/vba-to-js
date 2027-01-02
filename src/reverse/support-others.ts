// The support module's part of classes whose objects get fields under names that only the running
// program knows (desugar/open-classes.ts): the others are in a Dictionary that the object holds.
// A field of the class that got its value under such a name is in it too, as Empty, for its place.
import { P, type SupportProcedure } from './support-procedure';

export const OTHER_PROCEDURES: Readonly<Record<string, SupportProcedure>> = {
	OthersOf: P(
		[],
		`' The fields of an object that its class does not have; Nothing for an object of another class.
Private Function OthersOf(ByVal value As Variant) As Object
End Function`,
	),
	StoredOther: P(
		['LetAny', 'OthersOf', 'OwnName'],
		`' Stores value(name) where the class of the value may not have the field; False for other values.
Private Function StoredOther(ByVal value As Variant, ByVal name As String, ByVal item As Variant) As Boolean
	Dim others As Object, before As Variant, number As Long, source As String, text As String
	Set others = OthersOf(value)
	If others Is Nothing Then Exit Function
	StoredOther = True
	On Error Resume Next
	LetAny before, CallByName(value, OwnName(name), VbGet)
	Err.Clear
	If IsObject(item) Then CallByName value, OwnName(name), VbSet, item Else CallByName value, OwnName(name), VbLet, item
	number = Err.Number
	source = Err.Source
	text = Err.Description
	On Error GoTo 0
	If number = 438 Then
		If IsObject(item) Then Set others(name) = item Else others(name) = item
	ElseIf number <> 0 Then
		Err.Raise number, source, text
	ElseIf IsEmpty(before) Then
		others(name) = Empty
	End If
End Function`,
	),
	WithOthers: P(
		['LetAny'],
		`' The fields of an object with those that its class does not have, in the order they came; "later"
' names the fields that only some objects got.
Public Function WithOthers(ByVal fields As Object, ByVal others As Variant, ParamArray later() As Variant) As Object
	Dim key As Variant, item As Variant
	Set WithOthers = fields
	If Not IsObject(others) Then Exit Function
	For Each key In others.Keys
		LetAny item, others(key)
		If fields.Exists(key) Then
			LetAny item, fields(key)
			fields.Remove key
		End If
		If IsObject(item) Then Set fields(key) = item Else fields(key) = item
	Next
	For Each key In later
		If fields.Exists(key) And Not others.Exists(key) Then
			LetAny item, fields(key)
			fields.Remove key
			If IsObject(item) Then Set fields(key) = item Else fields(key) = item
		End If
	Next
End Function`,
	),
	DeleteMember: P(
		['DictDelete', 'IsRecord', 'OthersOf', 'OwnName'],
		`' delete value.name, where value may be an object of a class.
Public Function DeleteMember(ByVal value As Variant, ByVal name As Variant) As Boolean
	Dim others As Object
	DeleteMember = True
	If Not IsObject(value) Then Exit Function
	If IsRecord(value) Then
		DictDelete value, name
		Exit Function
	End If
	Set others = OthersOf(value)
	If Not others Is Nothing Then
		If others.Exists(name) Then others.Remove name
	End If
	' (A field that the class has stays, without a value.)
	On Error Resume Next
	CallByName value, OwnName(name), VbLet, Empty
	Err.Clear
End Function`,
	),
};

/** `Object.assign` into such an object. */
export function assignOthers(p: SupportProcedure): Record<'AssignFields', SupportProcedure> {
	const test = '\t\t\t\tIf IsObject(source(key)) Then';
	return {
		AssignFields: {
			...p,
			uses: [...p.uses, 'StoredOther'],
			lines: p.lines.flatMap((l) =>
				l === test
					? [
							'\t\t\t\tIf StoredOther(target, key, source(key)) Then',
							"\t\t\t\t\t' (It is stored.)",
							'\t\t\t\tElseIf IsObject(source(key)) Then',
						]
					: [l],
			),
		},
	};
}

/** `OthersOf` for the classes that have such fields. */
export function othersOf(classes: readonly string[], field: string): SupportProcedure {
	return P(
		[],
		`' The fields of an object that its class does not have; Nothing for an object of another class.
Private Function OthersOf(ByVal value As Variant) As Object
	If Not IsObject(value) Then Exit Function
	If value Is Nothing Then Exit Function
	Select Case TypeName(value)
		Case ${classes.map((c) => `"${c}"`).join(', ')}
			If Not IsObject(value.${field}) Then Set value.${field} = CreateObject("Scripting.Dictionary")
			Set OthersOf = value.${field}
	End Select
End Function`,
	);
}
