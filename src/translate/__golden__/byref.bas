Attribute VB_Name = "ByRefs"
Option Explicit

' ByRef parameters the procedure writes arrive as Ref<T>; the others are plain values.
Public Sub Swap(a As Long, b As Long)
    Dim t As Long
    t = a
    a = b
    b = t
End Sub

Public Function Twice(n As Long) As Long
    Twice = n * 2
End Function

Public Sub Demo()
    Dim x As Long, y As Long
    Dim values(1 To 3) As Long
    x = 1: y = 2
    Swap x, y
    Swap values(1), values(3)
    Debug.Print x, y, Twice(x)
End Sub
