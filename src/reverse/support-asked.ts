// What the running program tells of a member that may be a method: `if (x.post)`, `typeof x.post`.
// The methods of the classes are filled in where a program asks (substitutes/asked-methods.ts).
import { P, type SupportProcedure } from './support-procedure';

export const ASKED_PROCEDURES: Readonly<Record<string, SupportProcedure>> = {
	IsThere: P(
		['HasMethod', 'GetMember', 'IsTruthy'],
		`' Whether value.key is anything: a method is.
Public Function IsThere(ByVal value As Variant, ByVal key As String) As Boolean
	If HasMethod(value, key) Then IsThere = True Else IsThere = IsTruthy(GetMember(value, key))
End Function`,
	),
	TypeOfMember: P(
		['HasMethod', 'GetMember', 'TypeOfValue'],
		`' What typeof value.key gives.
Public Function TypeOfMember(ByVal value As Variant, ByVal key As String) As String
	If HasMethod(value, key) Then TypeOfMember = "function" Else TypeOfMember = TypeOfValue(GetMember(value, key))
End Function`,
	),
	MethodOf: P(
		['HasMethod', 'GetMember', 'LetAny'],
		`' value.key as a value: a method is an object that calls it.
Public Function MethodOf(ByVal value As Variant, ByVal key As String) As Variant
End Function`,
	),
	CallNamed: P(
		['HasMethod', 'GetMember', 'GivenTo', 'CallMemberAll', 'LetAny'],
		`' value.key(...args), where value.key is a method or a function that a field holds.
Public Function CallNamed(ByVal value As Variant, ByVal key As String, ByVal args As Variant) As Variant
	Dim out As Variant, held As Variant
	If HasMethod(value, key) Then
		LetAny out, CallMemberAll(value, key, GivenTo(value, key, args))
	Else
		LetAny held, GetMember(value, key)
		If Not IsObject(held) Then Err.Raise 438, , key & " is not a function"
		LetAny out, held.ApplyAll(args)
	End If
	If IsObject(out) Then Set CallNamed = out Else CallNamed = out
End Function`,
	),
	GivenTo: P(
		['MethodTakes'],
		`' The arguments of a method as VBA takes them: none that it has no use for, and all that it needs.
Public Function GivenTo(ByVal value As Variant, ByVal key As String, ByVal args As Variant) As Variant
	Dim takes As Long, needs As Long, count As Long
	takes = MethodTakes(value, key, needs)
	count = UBound(args) + 1
	If takes >= 0 And count > takes Then count = takes
	If count < needs Then count = needs
	If count = 0 Then args = Array() Else ReDim Preserve args(0 To count - 1)
	GivenTo = args
End Function`,
	),
	MethodTakes: P(
		[],
		`' How many arguments a method takes, or -1 where that is any number, and how many it needs.
Private Function MethodTakes(ByVal value As Variant, ByVal key As String, ByRef needs As Long) As Long
	MethodTakes = -1
End Function`,
	),
	NewLike: P(
		['NewObject'],
		`' A new object of the class of another one (Object.create(Object.getPrototypeOf(value))).
Public Function NewLike(ByVal value As Object) As Object
	Set NewLike = NewObject()
End Function`,
	),
	HasMethod: P(
		[],
		`' Whether the class of an object has a method of this name.
Private Function HasMethod(ByVal value As Variant, ByVal key As String) As Boolean
End Function`,
	),
};
