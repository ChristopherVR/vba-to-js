' Counts primes with a sieve: tight loops over a Boolean array, where compiled code shines.
Sub Main()
    Const LIMIT As Long = 1000000
    Dim composite() As Boolean, i As Long, j As Long, count As Long
    ReDim composite(2 To LIMIT)
    For i = 2 To LIMIT
        If Not composite(i) Then
            count = count + 1
            For j = i * 2 To LIMIT Step i
                composite(j) = True
            Next
        End If
    Next
    Debug.Print "Primes up to"; LIMIT; ":"; count
End Sub
