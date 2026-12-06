Attribute VB_Name = "Records"
Option Explicit

' A user-defined type and an enumeration.
Public Enum Shape
    Round = 1
    Square
    Triangle = 10
End Enum

Public Type Point
    X As Double
    Y As Double
End Type

Public Function Distance(a As Point, b As Point) As Double
    Distance = Sqr((a.X - b.X) ^ 2 + (a.Y - b.Y) ^ 2)
End Function

Public Function Corners(ByVal s As Shape) As Long
    Select Case s
        Case Round: Corners = 0
        Case Square: Corners = 4
        Case Else: Corners = 3
    End Select
End Function

Public Sub Demo()
    Dim p As Point, q As Point
    q.X = 3: q.Y = 4
    Debug.Print Distance(p, q), Corners(Square)
End Sub
