// The support module's part of Node's `fs`, `os` and `process`: files as UTF-8 text, folders, and
// what Windows knows of the run. Names come with either slash.
import { P, type SupportProcedure } from './support-procedure';

export const FILE_PROCEDURES: Readonly<Record<string, SupportProcedure>> = {
	FilePath: P(
		[],
		`' A name of a file as Windows writes it, without a backslash at its end.
Private Function FilePath(ByVal path As String) As String
	FilePath = Replace(path, "/", "\\")
	Do While Len(FilePath) > 1 And Right$(FilePath, 1) = "\\" And Right$(FilePath, 2) <> ":\\"
		FilePath = Left$(FilePath, Len(FilePath) - 1)
	Loop
End Function`,
	),
	PathKind: P(
		['FilePath'],
		`' "file", "folder", or "" for a name that nothing has.
Public Function PathKind(ByVal path As String) As String
	Dim flags As Long
	If Len(path) = 0 Or InStr(path, "*") > 0 Or InStr(path, "?") > 0 Then Exit Function
	On Error GoTo Missing
	flags = GetAttr(FilePath(path))
	If (flags And vbDirectory) <> 0 Then PathKind = "folder" Else PathKind = "file"
Missing:
End Function`,
	),
	ReadText: P(
		['FilePath'],
		`' The text of a file, whose bytes are UTF-8.
Public Function ReadText(ByVal path As String) As String
	Dim number As Integer, size As Long, bytes() As Byte, i As Long, at As Long
	Dim code As Long, more As Long, text As String
	number = FreeFile
	Open FilePath(path) For Binary Access Read As #number
	size = LOF(number)
	If size > 0 Then
		ReDim bytes(0 To size - 1)
		Get #number, 1, bytes
	End If
	Close #number
	If size = 0 Then Exit Function
	text = Space$(size)
	Do While i < size
		code = bytes(i)
		i = i + 1
		more = 0
		If code >= 240 And code < 248 Then
			more = 3
			code = code And 7
		ElseIf code >= 224 And code < 240 Then
			more = 2
			code = code And 15
		ElseIf code >= 192 And code < 224 Then
			more = 1
			code = code And 31
		ElseIf code >= 128 Then
			code = &HFFFD&
		End If
		Do While more > 0
			If i >= size Then
				code = &HFFFD&
				Exit Do
			End If
			If (bytes(i) And 192) <> 128 Then
				code = &HFFFD&
				Exit Do
			End If
			code = code * 64 + (bytes(i) And 63)
			i = i + 1
			more = more - 1
		Loop
		If code > 65535 Then
			code = code - 65536
			at = at + 1
			Mid$(text, at, 1) = ChrW$(&HD800& + code \\ 1024)
			code = &HDC00& + (code And 1023)
		End If
		at = at + 1
		Mid$(text, at, 1) = ChrW$(code)
	Loop
	ReadText = Left$(text, at)
End Function`,
	),
	WriteText: P(
		['FilePath', 'PathKind'],
		`' Writes a text as UTF-8: a new file, or more at the end of one.
Public Sub WriteText(ByVal path As String, ByVal text As String, ByVal adds As Boolean)
	Dim number As Integer, bytes() As Byte, i As Long, at As Long, code As Long, low As Long
	If Not adds And PathKind(path) = "file" Then Kill FilePath(path)
	number = FreeFile
	Open FilePath(path) For Binary Access Write As #number
	If Len(text) > 0 Then
		ReDim bytes(0 To Len(text) * 3 - 1)
		For i = 1 To Len(text)
			code = AscW(Mid$(text, i, 1)) And &HFFFF&
			If code >= &HD800& And code < &HDC00& And i < Len(text) Then
				low = AscW(Mid$(text, i + 1, 1)) And &HFFFF&
				If low >= &HDC00& And low < &HE000& Then
					code = 65536 + (code - &HD800&) * 1024 + (low - &HDC00&)
					i = i + 1
				End If
			End If
			If code >= &HD800& And code < &HE000& Then code = &HFFFD&
			If code < 128 Then
				bytes(at) = code
			ElseIf code < 2048 Then
				bytes(at) = 192 + code \\ 64
			ElseIf code < 65536 Then
				bytes(at) = 224 + code \\ 4096
			Else
				bytes(at) = 240 + code \\ 262144
				at = at + 1
				bytes(at) = 128 + (code \\ 4096 And 63)
			End If
			If code >= 2048 Then
				at = at + 1
				bytes(at) = 128 + (code \\ 64 And 63)
			End If
			If code >= 128 Then
				at = at + 1
				bytes(at) = 128 + (code And 63)
			End If
			at = at + 1
		Next
		ReDim Preserve bytes(0 To at - 1)
		Put #number, LOF(number) + 1, bytes
	End If
	Close #number
End Sub`,
	),
	FolderNames: P(
		['FilePath', 'NewArray'],
		`' The names of the files and folders in a folder, in the order Windows lists them.
Public Function FolderNames(ByVal path As String) As Variant
	Dim names As New Collection, name As String, i As Long, out As Variant
	path = FilePath(path)
	If Right$(path, 1) <> "\\" Then path = path & "\\"
	name = Dir$(path & "*", vbDirectory Or vbHidden Or vbSystem Or vbReadOnly)
	Do While Len(name) > 0
		If name <> "." And name <> ".." Then
			For i = 1 To names.Count
				If StrComp(UCase$(name), UCase$(names(i)), vbBinaryCompare) < 0 Then Exit For
			Next
			If i > names.Count Then names.Add name Else names.Add name, , i
		End If
		name = Dir$()
	Loop
	out = NewArray(names.Count)
	For i = 1 To names.Count
		out(i - 1) = names(i)
	Next
	FolderNames = out
End Function`,
	),
	FileSize: P(
		['FilePath'],
		`' How many bytes a file has.
Public Function FileSize(ByVal path As String) As Double
	FileSize = FileLen(FilePath(path))
End Function`,
	),
	MakeFolder: P(
		['FilePath'],
		`Public Sub MakeFolder(ByVal path As String)
	MkDir FilePath(path)
End Sub`,
	),
	RemovePath: P(
		['FilePath', 'PathKind'],
		`' Deletes one file, or one folder that is empty.
Public Sub RemovePath(ByVal path As String)
	If PathKind(path) = "folder" Then RmDir FilePath(path) Else Kill FilePath(path)
End Sub`,
	),
	CopyPath: P(
		['FilePath'],
		`Public Sub CopyPath(ByVal source As String, ByVal target As String)
	FileCopy FilePath(source), FilePath(target)
End Sub`,
	),
	RenamePath: P(
		['FilePath', 'PathKind'],
		`' Gives a file or a folder another name; a file that has it already goes.
Public Sub RenamePath(ByVal source As String, ByVal target As String)
	If PathKind(source) = "file" And PathKind(target) = "file" Then
		If StrComp(FilePath(source), FilePath(target), vbTextCompare) <> 0 Then Kill FilePath(target)
	End If
	Name FilePath(source) As FilePath(target)
End Sub`,
	),
	EnvironText: P(
		[],
		`' A variable of the environment, "" when there is none.
Public Function EnvironText(ByVal name As String) As String
	EnvironText = Environ$(name)
End Function`,
	),
	CurrentFolder: P(
		[],
		`Public Function CurrentFolder() As String
	CurrentFolder = CurDir$
End Function`,
	),
	PrintPart: P(
		[],
		`' Prints a text that goes on in the line: process.stdout.write(text).
Public Sub PrintPart(ByVal text As String)
	If Right$(text, 1) = vbLf Then
		Debug.Print Left$(text, Len(text) - 1)
	Else
		Debug.Print text;
	End If
End Sub`,
	),
	EndProgram: P(
		[],
		`' Ends the program where it stands: process.exit().
Public Sub EndProgram()
	End
End Sub`,
	),
};
