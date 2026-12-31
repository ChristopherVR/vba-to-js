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
	GetMember: P(
		['ArrayLength', 'DictGet', 'IsRecord', 'LetAny'],
		`' value.name where the kind of the value is not known: Empty for a key that is not there.
Public Function GetMember(ByVal value As Variant, ByVal name As Variant) As Variant
	Dim out As Variant
	If IsObject(value) Then
		If value Is Nothing Then Err.Raise 91
		If IsRecord(value) Then
			LetAny out, DictGet(value, name)
		Else
			LetAny out, CallByName(value, name, VbGet)
		End If
	ElseIf IsEmpty(value) Or IsNull(value) Then
		Err.Raise 91
	ElseIf name = "length" Then
		If IsArray(value) Then out = ArrayLength(value) Else If VarType(value) = vbString Then out = Len(value)
	End If
	If IsObject(out) Then Set GetMember = out Else GetMember = out
End Function`,
	),
	SetMember: P(
		['IsRecord'],
		`' value.name = item where the kind of the value is not known.
Public Sub SetMember(ByVal value As Variant, ByVal name As Variant, ByVal item As Variant)
	If Not IsObject(value) Then Err.Raise 424
	If value Is Nothing Then Err.Raise 91
	If Not IsRecord(value) Then
		If IsObject(item) Then CallByName value, name, VbSet, item Else CallByName value, name, VbLet, item
	ElseIf IsObject(item) Then
		Set value(name) = item
	Else
		value(name) = item
	End If
End Sub`,
	),
	CallMember: P(
		['GetMember', 'IsRecord', 'LetAny'],
		`' value.name(args) where the kind of the value is not known: a function that a Dictionary holds, or
' a method.
Public Function CallMember(ByVal value As Variant, ByVal name As String, ParamArray args() As Variant) As Variant
	Dim out As Variant, target As Object, method As String
	If Not IsObject(value) Then Err.Raise 424
	If value Is Nothing Then Err.Raise 91
	Set target = value
	method = name
	If IsRecord(value) Then
		Set target = GetMember(value, name)
		method = "Apply"
	End If
	Select Case UBound(args)
		Case -1: LetAny out, CallByName(target, method, VbMethod)
		Case 0: LetAny out, CallByName(target, method, VbMethod, args(0))
		Case 1: LetAny out, CallByName(target, method, VbMethod, args(0), args(1))
		Case 2: LetAny out, CallByName(target, method, VbMethod, args(0), args(1), args(2))
		Case 3: LetAny out, CallByName(target, method, VbMethod, args(0), args(1), args(2), args(3))
		Case 4: LetAny out, CallByName(target, method, VbMethod, args(0), args(1), args(2), args(3), args(4))
		Case 5: LetAny out, CallByName(target, method, VbMethod, args(0), args(1), args(2), args(3), args(4), args(5))
		Case Else: Err.Raise 5, , "A call by name takes at most 6 arguments"
	End Select
	If IsObject(out) Then Set CallMember = out Else CallMember = out
End Function`,
	),
};
