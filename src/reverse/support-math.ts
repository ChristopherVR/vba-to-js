// Host-independent numeric procedures emitted into the reverse translator's VBA support module.
import { P, type SupportProcedure } from './support-procedure';

export const MATH_PROCEDURES: Readonly<Record<string, SupportProcedure>> = {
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
};
