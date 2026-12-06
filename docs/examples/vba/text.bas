' String functions, Variant arrays and Select Case.
Sub Main()
    Dim words As Variant, w As Variant, initials As String
    words = Split("compile vba to javascript", " ")
    For Each w In words
        initials = initials & UCase$(Left$(w, 1))
        Select Case Len(w)
            Case Is <= 2: Debug.Print w; " is short"
            Case 3 To 7: Debug.Print w; " is medium"
            Case Else: Debug.Print w; " is long"
        End Select
    Next
    Debug.Print initials, StrReverse(initials), InStr(1, "javascript", "SCRIPT", vbTextCompare)
    Debug.Print Format(1234.5, "#,##0.00"), Replace("a-b-c", "-", "+"), Join(words, "_")
End Sub
