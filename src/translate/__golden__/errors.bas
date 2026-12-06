Attribute VB_Name = "Errors"
Option Explicit

' Error handling: a handler with a cleanup label, and Resume Next.
Public Function SafeDivide(ByVal a As Double, ByVal b As Double) As Double
    On Error GoTo Failed
    SafeDivide = a / b
Cleanup:
    Debug.Print "done"
    Exit Function
Failed:
    Debug.Print "error"; Err.Number; Err.Description
    Resume Cleanup
End Function

Public Sub TryAll()
    Dim x As Long
    On Error Resume Next
    x = 1 / 0
    Debug.Print "after", Err.Number
    On Error GoTo 0
End Sub
