VERSION 1.0 CLASS
BEGIN
  MultiUse = -1  'True
END
Attribute VB_Name = "Counter"
Option Explicit

' A class with a property pair, a read-only property and an event.
Public Event Changed(ByVal value As Long)

Private mCount As Long
Private mName As String

Private Sub Class_Initialize()
    mName = "counter"
End Sub

Public Property Get Count() As Long
    Count = mCount
End Property

Public Property Let Count(ByVal value As Long)
    mCount = value
    RaiseEvent Changed(value)
End Property

Public Property Get Name() As String
    Name = mName
End Property

Public Function Increment(Optional ByVal by As Long = 1) As Long
    Count = mCount + by
    Increment = mCount
End Function
