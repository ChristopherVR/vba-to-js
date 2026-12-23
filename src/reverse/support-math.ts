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
		`' Scale before squaring so intermediate powers stay in range for finite doubles.
Public Function JsHypot(ParamArray values() As Variant) As Double
	Dim entry As Variant, largest As Double, magnitude As Double, ratio As Double, total As Double
	For Each entry In values
		magnitude = Abs(CDbl(entry))
		If magnitude > largest Then largest = magnitude
	Next
	If largest = 0 Then Exit Function
	For Each entry In values
		ratio = CDbl(entry) / largest
		total = total + ratio * ratio
	Next
	JsHypot = largest * Sqr(total)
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
		`' Format a finite whole number in base 2..36 (lower-case digits).
Public Function IntToRadix(ByVal value As Double, ByVal radix As Long) As String
	Const DIGITS As String = "0123456789abcdefghijklmnopqrstuvwxyz"
	Dim neg As Boolean, n As Double, remVal As Long, out As String
	If radix < 2 Or radix > 36 Then Err.Raise 5
	n = Fix(value)
	If n = 0# Then
		IntToRadix = "0"
		Exit Function
	End If
	If n < 0# Then
		neg = True
		n = -n
	End If
	Do While n >= 1#
		remVal = CLng(n - Int(n / radix) * radix)
		out = Mid$(DIGITS, remVal + 1, 1) & out
		n = Int(n / radix)
	Loop
	If neg Then out = "-" & out
	IntToRadix = out
End Function`,
	),
};
