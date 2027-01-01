// What `console.table` prints: a line for each item, a column for each of their fields. The lines of
// the table are of + - and |, as the Immediate window has no characters for the ones of Node.
import { P, type SupportProcedure } from './support-procedure';

type Procedures = Readonly<Record<string, SupportProcedure>>;

export const TABLE_PROCEDURES: Procedures = {
	TableFields: P(
		['NewObject', 'ShowFields'],
		`' The items of an array, a Dictionary or an object of the program, or Nothing for another value.
Private Function TableFields(ByVal value As Variant) As Object
	Dim label As String, item As Variant, n As Long
	If IsObject(value) Then
		If value Is Nothing Then Exit Function
		If TypeName(value) = "Dictionary" Then Set TableFields = value Else Set TableFields = ShowFields(value, label)
	ElseIf IsArray(value) Then
		Set TableFields = NewObject()
		For Each item In value
			TableFields.Add n, item
			n = n + 1
		Next
	End If
End Function`,
	),
	TableText: P(
		['NewObject', 'ShowText', 'ShowValue', 'TableFields', 'TableLine'],
		`' The text of console.table: a line for each item, with the fields that only names or else all of them.
Public Function TableText(ByVal value As Variant, Optional ByVal only As Variant) As String
	Dim rows As Object, row As Object, columns As Object, key As Variant, name As Variant
	Dim cells() As String, hasValues As Boolean, r As Long, n As Long
	Set rows = TableFields(value)
	If rows Is Nothing Then
		TableText = ShowText(value)
		Exit Function
	End If
	Set columns = NewObject()
	If Not IsMissing(only) Then
		For Each name In only
			columns(CStr(name)) = columns.Count + 1
		Next
	Else
		For Each key In rows.Keys
			Set row = TableFields(rows(key))
			If row Is Nothing Then
				hasValues = True
			Else
				For Each name In row.Keys
					If Not columns.Exists(CStr(name)) Then columns.Add CStr(name), columns.Count + 1
				Next
			End If
		Next
	End If
	n = columns.Count + IIf(hasValues, 1, 0)
	ReDim cells(0 To rows.Count, 0 To n)
	cells(0, 0) = "(index)"
	If hasValues Then cells(0, n) = "Values"
	For Each name In columns.Keys
		cells(0, columns(name)) = name
	Next
	For Each key In rows.Keys
		r = r + 1
		cells(r, 0) = key
		Set row = TableFields(rows(key))
		If Not row Is Nothing Then
			For Each name In row.Keys
				If columns.Exists(CStr(name)) Then cells(r, columns(CStr(name))) = ShowValue(row(name), 1, 0)
			Next
		ElseIf hasValues Then
			cells(r, n) = ShowValue(rows(key), 1, 0)
		End If
	Next
	TableText = TableLine(cells, -1) & vbLf & TableLine(cells, 0) & vbLf & TableLine(cells, -1)
	For r = 1 To rows.Count
		TableText = TableText & vbLf & TableLine(cells, r)
	Next
	TableText = TableText & vbLf & TableLine(cells, -1)
End Function`,
	),
	TableLine: P(
		[],
		`' A line of a table, or the one between its parts for -1.
Private Function TableLine(ByRef cells() As String, ByVal r As Long) As String
	Dim c As Long, i As Long, width As Long
	For c = 0 To UBound(cells, 2)
		width = 0
		For i = 0 To UBound(cells, 1)
			If Len(cells(i, c)) > width Then width = Len(cells(i, c))
		Next
		If r < 0 Then
			TableLine = TableLine & "+" & String$(width + 2, "-")
		Else
			TableLine = TableLine & "| " & cells(r, c) & Space$(width - Len(cells(r, c)) + 1)
		End If
	Next
	TableLine = TableLine & IIf(r < 0, "+", "|")
End Function`,
	),
};
