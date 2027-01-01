// Host-independent numeric procedures emitted into the reverse translator's VBA support module.
import { P, type SupportProcedure } from './support-procedure';

export const MATH_PROCEDURES: Readonly<Record<string, SupportProcedure>> = {
	// A VBA-only export must preserve plain Basic's channel order, evaluation
	// order and range checks. Passing the operands once avoids reversing effects.
	BasicRGB: P(
		[],
		`Public Function BasicRGB(ByVal Red As Variant, ByVal Green As Variant, ByVal Blue As Variant) As Long
	Dim rr As Long, gg As Long, bb As Long
	rr = CLng(Red)
	If rr < 0 Or rr > 255 Then Err.Raise 5
	gg = CLng(Green)
	If gg < 0 Or gg > 255 Then Err.Raise 5
	bb = CLng(Blue)
	If bb < 0 Or bb > 255 Then Err.Raise 5
	BasicRGB = rr * 65536 + gg * 256 + bb
End Function`,
	),
	BasicRed: P(
		[],
		`Public Function BasicRed(ByVal ColorNumber As Long) As Integer
	BasicRed = (ColorNumber And &HFF0000&) \\ 65536
End Function`,
	),
	BasicGreen: P(
		[],
		`Public Function BasicGreen(ByVal Color As Long) As Integer
	BasicGreen = (Color And &HFF00&) \\ 256
End Function`,
	),
	BasicBlue: P(
		[],
		`Public Function BasicBlue(ByVal Color As Long) As Integer
	BasicBlue = Color And 255
End Function`,
	),
	JsRound: P(
		[],
		`' Round finite doubles toward the nearest integer, with ties toward positive infinity.
Public Function JsRound(ByVal value As Double) As Double
	Dim lower As Double
	lower = Int(value)
	JsRound = lower
	If value - lower >= 0.5 Then JsRound = lower + 1
End Function`,
	),
	JsAtan2: P(
		[],
		`' Compute a finite vector angle with ratios that cannot overflow.
Public Function JsAtan2(ByVal y As Double, ByVal x As Double) As Double
	Dim halfPi As Double, angle As Double
	halfPi = Atn(1#) * 2#
	If x = 0 Then
		If y > 0 Then JsAtan2 = halfPi
		If y < 0 Then JsAtan2 = -halfPi
		Exit Function
	End If
	If Abs(y) > Abs(x) Then
		angle = halfPi - Atn(Abs(x) / Abs(y))
	Else
		angle = Atn(Abs(y) / Abs(x))
	End If
	If x < 0 Then angle = 2# * halfPi - angle
	If y < 0 Then angle = -angle
	JsAtan2 = angle
End Function`,
	),
	JsLog1p: P(
		[],
		`' Compensate for rounding in 1 + x before taking the logarithm.
Public Function JsLog1p(ByVal x As Double) As Double
	Dim shifted As Double
	shifted = 1# + x
	If shifted = 1# Then
		JsLog1p = x
	Else
		JsLog1p = Log(shifted) * (x / (shifted - 1#))
	End If
End Function`,
	),
	JsExpm1: P(
		[],
		`' Avoid cancellation near zero and underflow at large negative inputs.
Public Function JsExpm1(ByVal x As Double) As Double
	Dim total As Double, term As Double, power As Long
	If x < -40# Then
		JsExpm1 = -1#
	ElseIf Abs(x) > 0.5 Then
		JsExpm1 = Exp(x) - 1#
	ElseIf Abs(x) < 1E-16 Then
		JsExpm1 = x
	Else
		total = x
		term = x
		' At Abs(x) <= 0.5, the terms after degree 18 are below double precision.
		For power = 2 To 18
			term = term * x / power
			total = total + term
		Next
		JsExpm1 = total
	End If
End Function`,
	),
	JsHypot: P(
		[],
		`' Scale before squaring so intermediate powers stay in range for finite doubles. One array stands
' for its items.
Public Function JsHypot(ParamArray values() As Variant) As Double
	Dim entry As Variant, all As Variant, largest As Double, magnitude As Double, ratio As Double, total As Double
	all = values
	If UBound(values) = 0 Then
		If IsArray(values(0)) Then all = values(0)
	End If
	For Each entry In all
		magnitude = Abs(CDbl(entry))
		If magnitude > largest Then largest = magnitude
	Next
	If largest = 0 Then Exit Function
	For Each entry In all
		ratio = CDbl(entry) / largest
		total = total + ratio * ratio
	Next
	JsHypot = largest * Sqr(total)
End Function`,
	),
	Calculate: P(
		['IsNotNumber', 'Add', 'JsRemainder'],
		`' a / b, a * b and so on in code that asks whether the result is a number: Null stands for NaN
' and the largest number for Infinity.
Public Function Calculate(ByVal a As Variant, ByVal operation As String, ByVal b As Variant) As Variant
	Const Largest As Double = 1.79769313486231E+308
	Dim x As Double, y As Double, sign As Double, endless As Boolean
	If operation = "+" And (VarType(a) = vbString Or VarType(b) = vbString) Then
		Calculate = Add(a, b)
		Exit Function
	End If
	Calculate = Null
	If IsNotNumber(a) Or IsNotNumber(b) Then Exit Function
	x = CDbl(a)
	y = CDbl(b)
	If VarType(a) = vbBoolean Then x = Abs(x)
	If VarType(b) = vbBoolean Then y = Abs(y)
	If operation = "-" Then
		y = -y
		operation = "+"
	End If
	endless = Abs(x) >= Largest Or Abs(y) >= Largest
	sign = Sgn(x) * Sgn(y)
	On Error GoTo TooLarge
	Select Case operation
	Case "+"
		sign = Sgn(x)
		If Not endless Then
			Calculate = x + y
		ElseIf Abs(x) < Largest Then
			Calculate = y
		ElseIf Abs(y) < Largest Or x = y Then
			Calculate = x
		End If
	Case "*"
		If Not endless Then
			Calculate = x * y
		ElseIf sign <> 0 Then
			Calculate = sign * Largest
		End If
	Case "/"
		If y = 0 Then
			If x <> 0 Then Calculate = Sgn(x) * Largest
		ElseIf Not endless Then
			Calculate = x / y
		ElseIf Abs(x) < Largest Then
			Calculate = 0#
		ElseIf Abs(y) < Largest Then
			Calculate = sign * Largest
		End If
	Case "%"
		If y <> 0 And Abs(x) < Largest Then
			If endless Then Calculate = x Else Calculate = JsRemainder(x, y)
		End If
	Case "**"
		sign = 1
		If x < 0 And y / 2 <> Int(y / 2) Then sign = -1
		If y = 0 Then
			Calculate = 1#
		ElseIf x = 0 Then
			If y < 0 Then Calculate = Largest Else Calculate = 0#
		ElseIf x > 0 Or y = Int(y) Then
			If Not (endless And Abs(x) = 1) Then Calculate = x ^ y
		End If
	End Select
	Exit Function
TooLarge:
	If Err.Number <> 6 Then Err.Raise Err.Number
	Calculate = sign * Largest
End Function`,
	),
	SquareRoot: P(
		['IsNotNumber'],
		`' Math.sqrt(value) in code that asks whether it is NaN, which Null stands for.
Public Function SquareRoot(ByVal value As Variant) As Variant
	SquareRoot = Null
	If IsNotNumber(value) Then Exit Function
	If value >= 1.79769313486231E+308 Then
		SquareRoot = value
	ElseIf value >= 0 Then
		SquareRoot = Sqr(value)
	End If
End Function`,
	),
	Logarithm: P(
		['IsNotNumber'],
		`' Math.log(value) in code that asks whether it is a number: Null for NaN, the largest for Infinity.
Public Function Logarithm(ByVal value As Variant) As Variant
	Logarithm = Null
	If IsNotNumber(value) Then Exit Function
	If value = 0 Then
		Logarithm = -1.79769313486231E+308
	ElseIf value >= 1.79769313486231E+308 Then
		Logarithm = value
	ElseIf value > 0 Then
		Logarithm = Log(value)
	End If
End Function`,
	),
	RoundNumber: P(
		['JsRound', 'IsNotNumber'],
		`' Math.round(value) in code that asks whether it is NaN, which Null stands for.
Public Function RoundNumber(ByVal value As Variant) As Variant
	If IsNotNumber(value) Then RoundNumber = Null Else RoundNumber = JsRound(value)
End Function`,
	),
	TextOfNumber: P(
		[],
		`' A number as text where Null stands for NaN and the largest number for Infinity.
Public Function TextOfNumber(ByVal value As Variant) As String
	If IsNull(value) Then
		TextOfNumber = "NaN"
	ElseIf IsEmpty(value) Then
		TextOfNumber = "undefined"
	ElseIf VarType(value) = vbString Then
		TextOfNumber = value
	ElseIf VarType(value) = vbBoolean Then
		If value Then TextOfNumber = "true" Else TextOfNumber = "false"
	ElseIf Abs(value) < 1.79769313486231E+308 Then
		TextOfNumber = CStr(value)
	ElseIf value > 0 Then
		TextOfNumber = "Infinity"
	Else
		TextOfNumber = "-Infinity"
	End If
End Function`,
	),
	JsRemainder: P(
		[],
		`Public Function JsRemainder(ByVal a As Double, ByVal b As Double) As Double
	JsRemainder = a - Fix(a / b) * b
End Function`,
	),
	JsCbrt: P(
		[],
		`' Root the magnitude, then refine without forming a cube that might overflow.
Public Function JsCbrt(ByVal value As Double) As Double
	Dim magnitude As Double, root As Double
	If value = 0# Then Exit Function
	magnitude = Abs(value)
	root = magnitude ^ (1# / 3#)
	root = root + (magnitude / root / root - root) / 3#
	If value < 0# Then root = -root
	JsCbrt = root
End Function`,
	),
	JsAsin: P(
		[],
		`' Inverse sine in radians for finite inputs in [-1, 1].
Public Function JsAsin(ByVal x As Double) As Double
	If x = 1# Then
		JsAsin = Atn(1#) * 2#
	ElseIf x = -1# Then
		JsAsin = -Atn(1#) * 2#
	Else
		JsAsin = Atn(x / Sqr(1# - x * x))
	End If
End Function`,
	),
	JsAcos: P(
		['JsAsin'],
		`' Inverse cosine in radians for finite inputs in [-1, 1].
Public Function JsAcos(ByVal x As Double) As Double
	JsAcos = Atn(1#) * 2# - JsAsin(x)
End Function`,
	),
	JsSinh: P(
		['JsExpm1'],
		`' Hyperbolic sine, avoiding cancellation near zero.
Public Function JsSinh(ByVal x As Double) As Double
	If Abs(x) < 1# Then
		JsSinh = (JsExpm1(x) - JsExpm1(-x)) / 2#
	Else
		JsSinh = (Exp(x) - Exp(-x)) / 2#
	End If
End Function`,
	),
	JsCosh: P(
		[],
		`' Hyperbolic cosine.
Public Function JsCosh(ByVal x As Double) As Double
	JsCosh = (Exp(x) + Exp(-x)) / 2#
End Function`,
	),
	JsTanh: P(
		['JsExpm1'],
		`' Hyperbolic tangent, clamping large magnitudes to +/-1.
Public Function JsTanh(ByVal x As Double) As Double
	Dim e2 As Double
	If x > 20# Then
		JsTanh = 1#
	ElseIf x < -20# Then
		JsTanh = -1#
	Else
		e2 = JsExpm1(2# * x)
		JsTanh = e2 / (e2 + 2#)
	End If
End Function`,
	),
	JsAsinh: P(
		['JsLog1p'],
		`' Inverse hyperbolic sine.
Public Function JsAsinh(ByVal x As Double) As Double
	Dim a As Double
	a = Abs(x)
	If a < 1# Then
		JsAsinh = Sgn(x) * JsLog1p(a + a * a / (1# + Sqr(1# + a * a)))
	Else
		JsAsinh = Sgn(x) * Log(a + Sqr(a * a + 1#))
	End If
End Function`,
	),
	JsAcosh: P(
		[],
		`' Inverse hyperbolic cosine for x >= 1.
Public Function JsAcosh(ByVal x As Double) As Double
	JsAcosh = Log(x + Sqr(x * x - 1#))
End Function`,
	),
	JsAtanh: P(
		[],
		`' Inverse hyperbolic tangent for -1 < x < 1.
Public Function JsAtanh(ByVal x As Double) As Double
	JsAtanh = 0.5 * Log((1# + x) / (1# - x))
End Function`,
	),
	JsImul: P(
		['ToInt32'],
		`' The low 32 bits of a product, as Math.imul gives them.
Public Function JsImul(ByVal a As Double, ByVal b As Double) As Double
	Dim x As Double, y As Double, low As Double
	x = ToInt32(a)
	y = ToInt32(b)
	low = x - Int(x / 65536#) * 65536#
	JsImul = ToInt32(ToInt32((x - low) / 65536# * y) * 65536# + low * y)
End Function`,
	),
	JsClz32: P(
		[],
		`' Count leading zero bits in the unsigned 32-bit integer value.
Public Function JsClz32(ByVal value As Double) As Long
	Dim u As Double, n As Long, bit As Double
	u = Fix(value)
	u = u - Int(u / 4294967296#) * 4294967296#
	If u < 0# Then u = u + 4294967296#
	If u = 0# Then
		JsClz32 = 32
		Exit Function
	End If
	bit = 2147483648#
	Do While bit >= 1# And u < bit
		n = n + 1
		bit = bit / 2#
	Loop
	JsClz32 = n
End Function`,
	),
	IntToRadix: P(
		[],
		`' A finite number in base 2..36 (lower-case digits), with the digits of a fraction that tell it apart.
Public Function IntToRadix(ByVal value As Double, ByVal radix As Long) As String
	Const DIGITS As String = "0123456789abcdefghijklmnopqrstuvwxyz"
	Dim neg As Boolean, n As Double, remVal As Long, out As String, part As Double, near As Double, tail As String
	If radix < 2 Or radix > 36 Then Err.Raise 5
	neg = value < 0#
	n = Fix(Abs(value))
	part = Abs(value) - n
	If part > 0# Then
		' Half of the step between this number and the next one.
		near = 2 ^ (Int(Log(Abs(value)) / Log(2#)) - 53)
		Do
			part = part * radix
			near = near * radix
			remVal = Int(part)
			part = part - remVal
			tail = tail & Mid$(DIGITS, remVal + 1, 1)
			If (part > 0.5 Or (part = 0.5 And remVal Mod 2 = 1)) And part + near > 1# Then
				' Rounded up, which a last digit hands on to the one before it.
				Do While Len(tail) > 0
					remVal = InStr(DIGITS, Right$(tail, 1))
					tail = Left$(tail, Len(tail) - 1)
					If remVal < radix Then
						tail = tail & Mid$(DIGITS, remVal + 1, 1)
						Exit Do
					End If
				Loop
				If Len(tail) = 0 Then n = n + 1#
				Exit Do
			End If
		Loop While part >= near
		If Len(tail) > 0 Then tail = "." & tail
	End If
	If n = 0# Then out = "0"
	Do While n >= 1#
		remVal = CLng(n - Int(n / radix) * radix)
		out = Mid$(DIGITS, remVal + 1, 1) & out
		n = Int(n / radix)
	Loop
	If neg Then out = "-" & out
	IntToRadix = out & tail
End Function`,
	),
};
