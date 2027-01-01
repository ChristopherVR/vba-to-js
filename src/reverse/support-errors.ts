// The support module's procedures for errors that are objects (see support.ts). VBA's Err carries a
// number, a source and a description; what `throw` was given stays in a variable of ErrorHeld until
// a handler asks for it. The three parts of Err tell whether the error handled is that one: an
// ordinary error that comes later is not mistaken for it.
import { P, type SupportProcedure } from './support-procedure';

/** `ClassNameOf`, with the cases of the classes that have another name in VBA. */
export const classNameOf = (cases: readonly string[] = []): SupportProcedure =>
	P(
		[],
		`' The name of the class of a value (x.constructor.name).
Public Function ClassNameOf(ByVal value As Variant) As String
	ClassNameOf = TypeName(value)
	If IsArray(value) Then
		ClassNameOf = "Array"
		Exit Function
	End If
	Select Case ClassNameOf
		Case "Dictionary"
			ClassNameOf = "Object"
		Case "Double", "Long", "Integer", "Single", "Currency"
			ClassNameOf = "Number"
		Case "TsError", "TsTypeError", "TsRangeError", "TsSyntaxError", "TsReferenceError", "TsEvalError", "TsURIError"
			ClassNameOf = Mid$(ClassNameOf, 3)${cases.map((c) => `\n${c}`).join('')}
	End Select
End Function`,
	);

/** An error that VBA raised, as the object that JavaScript would throw. */
export const caughtError = (cls: string, type = cls, range = cls): SupportProcedure =>
	P(
		[],
		`' An error that Visual Basic raised, as an object: a TypeError for a value of the wrong kind or a
' missing object or member, a RangeError for a number or a call stack that is too large.
Public Function CaughtError(ByVal number As Long, ByVal message As String) As Object
	Select Case number
${[
	['13, 91, 424, 438', type],
	['6, 28', range],
]
	.filter(([, made]) => made !== cls)
	.map(([numbers, made]) => `\t\tCase ${numbers}: Set CaughtError = New ${made}\n`)
	.join('')}		Case Else: Set CaughtError = New ${cls}
	End Select
	CaughtError.message = message
End Function`,
	);

export const ERROR_PROCEDURES: Readonly<Record<string, SupportProcedure>> = {
	CaughtError: caughtError('TsError'),
	ThrowValue: P(
		['ErrorHeld', 'ErrorText'],
		`' Raises an error that carries a value (throw value). TakeThrown gives a handler the value.
Public Sub ThrowValue(ByVal value As Variant, Optional ByVal number As Long = 0)
	Dim source As String, description As String
	If number = 0 Then number = vbObjectError + 513
	source = TypeName(value)
	description = ErrorText(value)
	ErrorHeld True, value, number, source, description
	Err.Raise number, source, description
End Sub`,
	),
	TakeThrown: P(
		['ErrorHeld'],
		`' Whether the error a handler has comes from ThrowValue; target is then the value thrown.
Public Function TakeThrown(ByRef target As Variant, ByVal number As Long, ByVal source As String, ByVal description As String) As Boolean
	TakeThrown = ErrorHeld(False, target, number, source, description)
End Function`,
	),
	ErrorHeld: P(
		[],
		`' Keeps the value being thrown, or gives it back (once) for the error that carries it.
Private Function ErrorHeld(ByVal keep As Boolean, ByRef value As Variant, ByVal number As Long, ByVal source As String, ByVal description As String) As Boolean
	Static held As Variant, heldNumber As Long, heldSource As String, heldDescription As String
	If keep Then
		If IsObject(value) Then Set held = value Else held = value
		heldNumber = number
		heldSource = source
		heldDescription = description
	Else
		' (CallByName gives error 440 for each error of what it calls.)
		If heldNumber <> 0 And (number = 440 Or (number = heldNumber And source = heldSource And description = heldDescription)) Then
			If IsObject(held) Then Set value = held Else value = held
			ErrorHeld = True
		End If
		held = Empty
		heldNumber = 0
	End If
End Function`,
	),
	ErrorText: P(
		['ToText'],
		`' The Description of an error that carries a value: its message, or the value as text.
Private Function ErrorText(ByVal value As Variant) As String
	If Not IsObject(value) Then
		ErrorText = ToText(value)
		Exit Function
	End If
	ErrorText = TypeName(value)
	On Error Resume Next
	If ErrorText = "Dictionary" Then
		If value.Exists("message") Then ErrorText = value("message")
	Else
		ErrorText = value.message
	End If
End Function`,
	),
	MemberOf: P(
		[],
		`' A member of an object whose kind is not known: a key of a Dictionary, or a property.
Public Function MemberOf(ByVal value As Variant, ByVal name As String) As Variant
	Dim found As Variant
	If Not IsObject(value) Then Err.Raise 424
	If value Is Nothing Then Err.Raise 91
	If TypeName(value) = "Dictionary" Then
		If Not value.Exists(name) Then Exit Function
		If IsObject(value(name)) Then Set found = value(name) Else found = value(name)
	Else
		On Error Resume Next
		found = CallByName(value, name, VbGet)
		If Err.Number <> 0 Then
			Err.Clear
			Set found = CallByName(value, name, VbGet)
		End If
		On Error GoTo 0
	End If
	If IsObject(found) Then Set MemberOf = found Else MemberOf = found
End Function`,
	),
	ClassNameOf: classNameOf(),
	ObjectText: P(
		['ToText'],
		`' A value as text, where an object may have a toString of its own.
Public Function ObjectText(ByVal value As Variant) As String
	ObjectText = ToText(value)
	If Not IsObject(value) Then Exit Function
	If value Is Nothing Then Exit Function
	If TypeName(value) = "Dictionary" Then Exit Function
	On Error Resume Next
	ObjectText = value.toString()
End Function`,
	),
};
