' On Error and Err behave as in VBA in both executors.
Sub Main()
    On Error GoTo Handler
    Debug.Print SafeDivide(10, 4)
    Debug.Print SafeDivide(1, 0)
    Err.Raise 513 + vbObjectError, "Main", "Custom failure"
    Debug.Print "not reached"
    Exit Sub
Handler:
    Debug.Print "Handled"; Err.Number - vbObjectError; Err.Description
End Sub

Function SafeDivide(ByVal a As Double, ByVal b As Double) As Variant
    On Error Resume Next
    SafeDivide = a / b
    If Err.Number <> 0 Then SafeDivide = "error " & Err.Number & ": " & Err.Description
End Function
