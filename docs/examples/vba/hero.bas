' Fibonacci, the home page's example.
Function Fib(ByVal n As Long) As Long
    If n < 2 Then
        Fib = n
    Else
        Fib = Fib(n - 1) + Fib(n - 2)
    End If
End Function

Sub Main()
    Debug.Print "Fib(20) ="; Fib(20)
End Sub
