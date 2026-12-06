Attribute VB_Name = "Standard"
Option Explicit

' A standard module: constants, a module variable, functions and a loop.
Public Const Greeting As String = "Hello"
Private calls As Long

' Adds two numbers.
Public Function Add(ByVal a As Long, ByVal b As Long) As Long
    calls = calls + 1
    Add = a + b
End Function

Public Function Describe(ByVal n As Long) As String
    If n < 0 Then
        Describe = "negative"
    ElseIf n = 0 Then
        Describe = "zero"
    Else
        Describe = "positive"
    End If
End Function

Public Sub Main()
    Dim i As Long, total As Long
    For i = 1 To 10
        If i Mod 2 = 0 Then total = Add(total, i)
    Next i

    Select Case total
        Case 30
            Debug.Print Greeting & ", thirty"
        Case Else
            Debug.Print "total"; total
    End Select
    Do While total > 0
        total = total \ 2
    Loop
End Sub
