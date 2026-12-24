// The class of a proxy: the members of a Dictionary that the writers use for an object, each calling
// the function of the handler for it, or doing what a Dictionary does. The support procedures that
// ask a Dictionary whether it has a key before they read it do not ask a proxy, which would run the
// `has` trap: they are written in another form here.
import type { GeneratedModules } from '../generated';
import { FOR_PROXIES } from '../support-proxies';

const names = new WeakMap<GeneratedModules, string>();

/** The class of the project's proxies, made when first used. */
export function proxyClass(generated: GeneratedModules, indent: string): string {
	const known = names.get(generated);
	if (known !== undefined) return known;
	const { support } = generated;
	support.replace(FOR_PROXIES);
	for (const used of ['LetAny', 'DictGet', 'DictDelete', 'IsTruthy', 'ArrayPush'])
		support.call(used);
	const procedures = [
		{ name: 'Item', kind: 'Property Get' },
		{ name: 'Item', kind: 'Property Let' },
		{ name: 'Item', kind: 'Property Set' },
		{ name: 'Exists', kind: 'Function' },
		{ name: 'Remove', kind: 'Sub' },
		{ name: 'Keys', kind: 'Function' },
		{ name: 'Items', kind: 'Function' },
		{ name: 'Count', kind: 'Property Get' },
	] as const;
	const { name } = generated.addClass(
		'TsProxy',
		() => lines(support.name).map((l) => l.replace(/^\t+/, (t) => indent.repeat(t.length))),
		[
			...procedures.map((p) => ({ ...p, scope: 'Public' as const })),
			{ name: 'Store', kind: 'Sub', scope: 'Private' },
		],
	);
	names.set(generated, name);
	return name;
}

const lines = (support: string): string[] =>
	`Option Explicit
' An object read and written through the functions of a handler (new Proxy(target, handler)).
Public Target As Object
Public OnGet As Object
Public OnSet As Object
Public OnHas As Object
Public OnDelete As Object
Public OnKeys As Object

Public Property Get Item(ByVal key As Variant) As Variant
Attribute Item.VB_UserMemId = 0
	Dim value As Variant
	If OnGet Is Nothing Then
		${support}.LetAny value, ${support}.DictGet(Target, key)
	Else
		${support}.LetAny value, OnGet.Apply(Target, key, Me)
	End If
	If IsObject(value) Then Set Item = value Else Item = value
End Property

Public Property Let Item(ByVal key As Variant, ByVal value As Variant)
	Store key, value
End Property

Public Property Set Item(ByVal key As Variant, ByVal value As Variant)
	Store key, value
End Property

Public Function Exists(ByVal key As Variant) As Boolean
	If OnHas Is Nothing Then Exists = Target.Exists(key) Else Exists = ${support}.IsTruthy(OnHas.Apply(Target, key))
End Function

Public Sub Remove(ByVal key As Variant)
	If OnDelete Is Nothing Then
		${support}.DictDelete Target, key
	ElseIf Not ${support}.IsTruthy(OnDelete.Apply(Target, key)) Then
		Err.Raise vbObjectError + 513, , "'deleteProperty' on proxy: trap returned falsish for property '" & key & "'"
	End If
End Sub

Public Function Keys() As Variant
	Dim out As Variant, key As Variant
	If OnKeys Is Nothing Then
		Keys = Target.Keys
		Exit Function
	End If
	out = Array()
	For Each key In OnKeys.Apply(Target)
		If Target.Exists(key) Then ${support}.ArrayPush out, key
	Next
	Keys = out
End Function

Public Function Items() As Variant
	Dim out As Variant, key As Variant
	out = Array()
	For Each key In Me.Keys
		${support}.ArrayPush out, Me.Item(key)
	Next
	Items = out
End Function

Public Property Get Count() As Long
	Count = UBound(Me.Keys) + 1
End Property

Private Sub Store(ByVal key As Variant, ByVal value As Variant)
	If OnSet Is Nothing Then
		If IsObject(value) Then Set Target(key) = value Else Target(key) = value
	ElseIf Not ${support}.IsTruthy(OnSet.Apply(Target, key, value, Me)) Then
		Err.Raise vbObjectError + 513, , "'set' on proxy: trap returned falsish for property '" & key & "'"
	End If
End Sub`.split('\n');
