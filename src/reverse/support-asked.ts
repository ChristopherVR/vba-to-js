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
	HasMethod: P(
		[],
		`' Whether the class of an object has a method of this name.
Private Function HasMethod(ByVal value As Variant, ByVal key As String) As Boolean
End Function`,
	),
};
