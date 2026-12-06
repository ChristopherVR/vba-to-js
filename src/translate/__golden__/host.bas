Attribute VB_Name = "HostCalls"
Option Explicit

' Host objects: Excel's Range and Worksheets reach the host object the caller supplies.
Public Sub FillSheet()
    Dim r As Range
    Dim i As Long
    Set r = Worksheets("Data").Range("A1:A10")
    For i = 1 To 10
        r.Cells(i, 1).Value = i * i
    Next i
    With Range("B1")
        .Value = "Total"
        .Font.Bold = True
    End With
    Application.StatusBar = "filled"
End Sub
