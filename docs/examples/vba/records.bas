' User-defined types, a Collection and a recursive Function.
Type Item
    Name As String
    Price As Currency
    Quantity As Long
End Type

Sub Main()
    Dim basket As New Collection, it As Item, i As Long, total As Currency
    basket.Add "pen", "a"
    basket.Add "notebook", "b"
    it.Name = "stapler": it.Price = 7.5: it.Quantity = 2
    total = it.Price * it.Quantity
    For i = 1 To basket.Count
        Debug.Print i; basket(i)
    Next
    Debug.Print it.Name; total; TypeName(total)
    Debug.Print "10! ="; Factorial(10)
End Sub

Function Factorial(ByVal n As Long) As Double
    If n <= 1 Then Factorial = 1 Else Factorial = n * Factorial(n - 1)
End Function
