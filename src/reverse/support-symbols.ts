// The support module's symbols: a text that ends in a mark no other text has. `Symbol()` numbers
// each one, and `Symbol.for(key)` gives the same text for the same key.
import { P, type SupportProcedure } from './support-procedure';

export const SYMBOL_PROCEDURES: Readonly<Record<string, SupportProcedure>> = {
	SymbolNew: P(
		[],
		`' Symbol(description): a text of its own.
Public Function SymbolNew(Optional ByVal description As Variant) As String
	symbolCount = symbolCount + 1
	If IsMissing(description) Then
		SymbolNew = "Symbol()" & vbNullChar & "?" & symbolCount
	Else
		SymbolNew = "Symbol(" & description & ")" & vbNullChar & "@" & symbolCount
	End If
End Function`,
		["' How many symbols were made.", 'Private symbolCount As Long'],
	),
	SymbolFor: P(
		[],
		`' Symbol.for(key): the same symbol for the same key.
Public Function SymbolFor(ByVal key As String) As String
	SymbolFor = "Symbol(" & key & ")" & vbNullChar & "@"
End Function`,
	),
	IsSymbol: P(
		[],
		`' Whether a value is a symbol.
Public Function IsSymbol(ByVal value As Variant) As Boolean
	If VarType(value) = vbString Then IsSymbol = value Like "Symbol(*)" & vbNullChar & "[?@]*"
End Function`,
	),
	SymbolText: P(
		[],
		`' s.toString(): Symbol(description).
Public Function SymbolText(ByVal symbol As String) As String
	SymbolText = Left$(symbol, InStrRev(symbol, vbNullChar) - 1)
End Function`,
	),
	SymbolDescription: P(
		[],
		`' s.description, Empty for a symbol made without one.
Public Function SymbolDescription(ByVal symbol As String) As Variant
	Dim last As Long
	last = InStrRev(symbol, vbNullChar)
	If Mid$(symbol, last + 1, 1) <> "?" Then SymbolDescription = Mid$(symbol, 8, last - 9)
End Function`,
	),
	SymbolKeyFor: P(
		['SymbolDescription'],
		`' Symbol.keyFor(s): the key of a symbol of Symbol.for, else Empty.
Public Function SymbolKeyFor(ByVal symbol As String) As Variant
	If Right$(symbol, 1) = "@" Then SymbolKeyFor = SymbolDescription(symbol)
End Function`,
	),
	PlainKeys: P(
		['ArrayPush', 'IsSymbol', 'KeysOf'],
		`' The keys of an object that are no symbols (Object.keys(o), for ... in).
Public Function PlainKeys(ByVal value As Variant) As Variant
	Dim out As Variant, key As Variant
	out = Array()
	For Each key In KeysOf(value)
		If Not IsSymbol(key) Then ArrayPush out, key
	Next
	PlainKeys = out
End Function`,
	),
	SymbolKeys: P(
		['ArrayPush', 'IsSymbol', 'KeysOf'],
		`' The symbols an object has as keys (Object.getOwnPropertySymbols(o)).
Public Function SymbolKeys(ByVal value As Variant) As Variant
	Dim out As Variant, key As Variant
	out = Array()
	For Each key In KeysOf(value)
		If IsSymbol(key) Then ArrayPush out, key
	Next
	SymbolKeys = out
End Function`,
	),
	PlainValues: P(
		['ArrayPush', 'PlainKeys'],
		`' The values of an object, without those a symbol is the key of (Object.values(o)).
Public Function PlainValues(ByVal o As Object) As Variant
	Dim out As Variant, key As Variant
	out = Array()
	For Each key In PlainKeys(o)
		ArrayPush out, o(key)
	Next
	PlainValues = out
End Function`,
	),
	PlainEntries: P(
		['ArrayPush', 'PlainKeys'],
		`' The keys and values of an object as pairs, without its symbols (Object.entries(o)).
Public Function PlainEntries(ByVal o As Object) As Variant
	Dim out As Variant, key As Variant
	out = Array()
	For Each key In PlainKeys(o)
		ArrayPush out, Array(key, o(key))
	Next
	PlainEntries = out
End Function`,
	),
	PlainObject: P(
		['PlainKeys'],
		`' An object as JSON has it, without the symbols among its keys, at any depth.
Public Function PlainObject(ByVal value As Variant) As Variant
	Dim out As Object, key As Variant, i As Long
	If IsArray(value) Then
		For i = LBound(value) To UBound(value)
			If IsObject(value(i)) Then Set value(i) = PlainObject(value(i)) Else value(i) = PlainObject(value(i))
		Next
		PlainObject = value
	ElseIf Not IsObject(value) Then
		PlainObject = value
	ElseIf TypeName(value) <> "Dictionary" Then
		Set PlainObject = value
	Else
		Set out = CreateObject("Scripting.Dictionary")
		For Each key In PlainKeys(value)
			If IsObject(value(key)) Then Set out(key) = PlainObject(value(key)) Else out(key) = PlainObject(value(key))
		Next
		Set PlainObject = out
	End If
End Function`,
	),
};
