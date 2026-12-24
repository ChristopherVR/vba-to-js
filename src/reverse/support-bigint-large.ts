// BigInts past 28 digits: sums on arrays of 24-bit parts, whose products a Double holds exactly.
import { P, type SupportProcedure } from './support-procedure';

export const LARGE_PROCEDURES: Readonly<Record<string, SupportProcedure>> = {
	BigLimbs: P(
		[],
		`' The size of a BigInt in parts of 24 bits, the lowest first, and its sign.
Public Function BigLimbs(ByVal value As Variant, ByRef sign As Long) As Long()
	Dim out() As Long, i As Long, q As Variant, r As Variant
	If VarType(value) = vbArray + vbLong Then
		sign = value(-1)
		ReDim out(0 To UBound(value))
		For i = 0 To UBound(value)
			out(i) = value(i)
		Next
	ElseIf VarType(value) = vbDecimal Then
		sign = Sgn(value)
		value = Abs(value)
		ReDim out(0 To 4)
		For i = 0 To 4
			q = Fix(value / 16777216)
			r = value - q * 16777216
			' The quotient is rounded to 28 digits, which can carry it to the next whole number.
			If r < 0 Then
				q = q - 1
				r = r + 16777216
			End If
			out(i) = r
			value = q
		Next
	Else
		Err.Raise 13, , "A BigInt can only be combined with another BigInt"
	End If
	BigLimbs = out
End Function`,
	),
	BigPack: P(
		[],
		`' The BigInt of a size and a sign: a Decimal when 28 digits hold it.
Public Function BigPack(ByRef limbs() As Long, ByVal sign As Long) As Variant
	Dim n As Long, i As Long, d As Variant, out() As Long
	n = UBound(limbs)
	Do While n > 0
		If limbs(n) <> 0 Then Exit Do
		n = n - 1
	Loop
	If n < 4 Then
		d = CDec(0)
		For i = n To 0 Step -1
			d = d * 16777216 + limbs(i)
		Next
		If d < CDec("10000000000000000000000000000") Then
			If sign < 0 Then BigPack = CDec(0) - d Else BigPack = d
			Exit Function
		End If
	End If
	ReDim out(-1 To n)
	out(-1) = sign
	For i = 0 To n
		out(i) = limbs(i)
	Next
	BigPack = out
End Function`,
	),
	BigSize: P(
		[],
		`' Compares two sizes: -1, 0 or 1.
Public Function BigSize(ByRef x() As Long, ByRef y() As Long) As Long
	Dim i As Long, a As Long, b As Long
	For i = IIf(UBound(x) > UBound(y), UBound(x), UBound(y)) To 0 Step -1
		a = 0
		b = 0
		If i <= UBound(x) Then a = x(i)
		If i <= UBound(y) Then b = y(i)
		If a <> b Then
			BigSize = Sgn(a - b)
			Exit Function
		End If
	Next
End Function`,
	),
	BigAddLimbs: P(
		['BigLimbs', 'BigPack', 'BigSize'],
		`' a + b where the sum may need more than 28 digits.
Public Function BigAddLimbs(ByVal a As Variant, ByVal b As Variant) As Variant
	Dim x() As Long, y() As Long, z() As Long, sx As Long, sy As Long, n As Long, i As Long, t As Long, carry As Long
	x = BigLimbs(a, sx)
	y = BigLimbs(b, sy)
	If sx = 0 Then sx = sy
	If sy = 0 Then sy = sx
	If sx <> sy And BigSize(x, y) < 0 Then
		z = x: x = y: y = z
		sx = sy
		sy = -sx
	End If
	n = IIf(UBound(x) > UBound(y), UBound(x), UBound(y)) + 1
	ReDim Preserve x(0 To n)
	ReDim Preserve y(0 To n)
	For i = 0 To n
		If sx = sy Then t = x(i) + y(i) + carry Else t = x(i) - y(i) + carry
		If t < 0 Then
			x(i) = t + 16777216
			carry = -1
		Else
			x(i) = t And 16777215
			carry = t \\ 16777216
		End If
	Next
	BigAddLimbs = BigPack(x, sx)
End Function`,
	),
	BigMultiplyLimbs: P(
		['BigLimbs', 'BigPack'],
		`' a * b where the product may need more than 28 digits.
Public Function BigMultiplyLimbs(ByVal a As Variant, ByVal b As Variant) As Variant
	Dim x() As Long, y() As Long, z() As Long, sx As Long, sy As Long, i As Long, j As Long, t As Double, carry As Double
	x = BigLimbs(a, sx)
	y = BigLimbs(b, sy)
	ReDim z(0 To UBound(x) + UBound(y) + 1)
	For i = 0 To UBound(x)
		If x(i) <> 0 Then
			carry = 0
			For j = 0 To UBound(y)
				t = CDbl(x(i)) * y(j) + z(i + j) + carry
				carry = Int(t / 16777216#)
				z(i + j) = t - carry * 16777216#
			Next
			z(i + j) = carry
		End If
	Next
	BigMultiplyLimbs = BigPack(z, sx * sy)
End Function`,
	),
	BigScale: P(
		[],
		`' Multiplies a size by a small number and adds another; what does not fit is given back.
Public Function BigScale(ByRef x() As Long, ByVal factor As Double, ByVal carry As Double) As Double
	Dim i As Long, t As Double
	For i = 0 To UBound(x)
		t = x(i) * factor + carry
		carry = Int(t / 16777216#)
		x(i) = t - carry * 16777216#
	Next
	BigScale = carry
End Function`,
	),
	BigSplit: P(
		[],
		`' Divides a size by a small number; the remainder is given back.
Public Function BigSplit(ByRef x() As Long, ByVal divisor As Double) As Double
	Dim i As Long, t As Double, r As Double
	For i = UBound(x) To 0 Step -1
		t = r * 16777216# + x(i)
		x(i) = Int(t / divisor)
		r = t - x(i) * divisor
	Next
	BigSplit = r
End Function`,
	),
	BigDivideLimbs: P(
		['BigLimbs', 'BigPack', 'BigScale', 'BigSplit'],
		`' a / b where one has more than 28 digits: long division, a part of 24 bits at a time.
Public Function BigDivideLimbs(ByVal a As Variant, ByVal b As Variant, ByRef remainder As Variant) As Variant
	Dim u() As Long, v() As Long, q() As Long, su As Long, sv As Long, n As Long, m As Long, i As Long, j As Long
	Dim d As Double, guess As Double, rest As Double, t As Double, carry As Double, lost As Double
	u = BigLimbs(a, su)
	v = BigLimbs(b, sv)
	n = UBound(v)
	Do While v(n) = 0
		n = n - 1
	Loop
	ReDim Preserve v(0 To n)
	If n = 0 Then
		v(0) = BigSplit(u, v(0))
		BigDivideLimbs = BigPack(u, su * sv)
		remainder = BigPack(v, su)
		Exit Function
	End If
	' With a large first part of the divisor, the guess of each part is at most 2 too high.
	d = Int(16777216# / (v(n) + 1))
	m = UBound(u) + 1
	ReDim Preserve u(0 To m)
	lost = BigScale(u, d, 0)
	lost = BigScale(v, d, 0)
	ReDim q(0 To m)
	For j = m - n - 1 To 0 Step -1
		t = u(j + n + 1) * 16777216# + u(j + n)
		guess = Int(t / v(n))
		If guess > 16777215# Then guess = 16777215#
		rest = t - guess * v(n)
		Do While rest < 16777216#
			If guess * v(n - 1) <= rest * 16777216# + u(j + n - 1) Then Exit Do
			guess = guess - 1
			rest = rest + v(n)
		Loop
		carry = 0
		For i = 0 To n + 1
			t = u(i + j) + carry
			If i <= n Then t = t - guess * v(i)
			carry = Int(t / 16777216#)
			u(i + j) = t - carry * 16777216#
		Next
		If carry < 0 Then
			guess = guess - 1
			carry = 0
			For i = 0 To n + 1
				t = u(i + j) + carry
				If i <= n Then t = t + v(i)
				carry = Int(t / 16777216#)
				u(i + j) = t - carry * 16777216#
			Next
		End If
		q(j) = guess
	Next
	lost = BigSplit(u, d)
	BigDivideLimbs = BigPack(q, su * sv)
	remainder = BigPack(u, su)
End Function`,
	),
	BigTwos: P(
		[],
		`' The two's complement of a size, in place.
Public Sub BigTwos(ByRef x() As Long)
	Dim i As Long, t As Long, carry As Long
	carry = 1
	For i = 0 To UBound(x)
		t = 16777215 - x(i) + carry
		x(i) = t And 16777215
		carry = t \\ 16777216
	Next
End Sub`,
	),
	BigDigits: P(
		['BigScale'],
		`' The size that digits write.
Public Function BigDigits(ByVal text As String, ByVal radix As Long) As Long()
	Dim out() As Long, at As Long, i As Long, run As Long, part As Double, factor As Double, digit As Long, carry As Double
	run = Int(Log(16777216#) / Log(radix) + 0.000001)
	ReDim out(0 To 0)
	at = 1
	Do While at <= Len(text)
		part = 0
		factor = 1
		For i = at To at + run - 1
			If i > Len(text) Then Exit For
			digit = InStr("0123456789abcdefghijklmnopqrstuvwxyz", LCase$(Mid$(text, i, 1))) - 1
			If digit < 0 Or digit >= radix Then Err.Raise 5, , "The text is no whole number, so it cannot be a BigInt"
			part = part * radix + digit
			factor = factor * radix
		Next
		at = i
		carry = BigScale(out, factor, part)
		If carry > 0 Then
			ReDim Preserve out(0 To UBound(out) + 1)
			out(UBound(out)) = carry
		End If
	Loop
	BigDigits = out
End Function`,
	),
	BigTextLimbs: P(
		['BigLimbs', 'BigSplit'],
		`' The digits of a BigInt of any size in any radix.
Public Function BigTextLimbs(ByVal value As Variant, ByVal radix As Long) As String
	Dim x() As Long, sign As Long, n As Long, i As Long, run As Long, part As Long, digits As String, out As String
	x = BigLimbs(value, sign)
	run = Int(Log(16777216#) / Log(radix) + 0.000001)
	Do
		n = UBound(x)
		Do While n > 0
			If x(n) <> 0 Then Exit Do
			n = n - 1
		Loop
		ReDim Preserve x(0 To n)
		part = BigSplit(x, radix ^ run)
		digits = ""
		For i = 1 To run
			digits = Mid$("0123456789abcdefghijklmnopqrstuvwxyz", part Mod radix + 1, 1) & digits
			part = part \\ radix
		Next
		out = digits & out
	Loop While n > 0 Or x(0) > 0
	Do While Len(out) > 1 And Left$(out, 1) = "0"
		out = Mid$(out, 2)
	Loop
	BigTextLimbs = IIf(sign < 0, "-", "") & out
End Function`,
	),
	BigNumberLimbs: P(
		['BigLimbs'],
		`' The Double nearest to a BigInt: its first 53 bits, rounded by the bits after them.
Public Function BigNumberLimbs(ByVal value As Variant) As Double
	Dim x() As Long, sign As Long, n As Long, i As Long, k As Long, m As Double, t As Double, rest As Double, bits As Long, more As Boolean
	x = BigLimbs(value, sign)
	n = UBound(x)
	Do While n > 0
		If x(n) <> 0 Then Exit Do
		n = n - 1
	Loop
	m = x(n)
	bits = 1
	Do While 2# ^ bits <= m
		bits = bits + 1
	Loop
	For i = n - 1 To 0 Step -1
		If bits >= 53 Then
			If k = 0 Then
				rest = x(i) / 16777216#
			ElseIf x(i) <> 0 Then
				more = True
			End If
			k = k + 24
		ElseIf bits + 24 <= 53 Then
			m = m * 16777216# + x(i)
			bits = bits + 24
		Else
			t = 2# ^ (24 - (53 - bits))
			m = m * 2# ^ (53 - bits) + Int(x(i) / t)
			rest = (x(i) - Int(x(i) / t) * t) / t
			k = 24 - (53 - bits)
			bits = 53
		End If
	Next
	If rest > 0.5 Or (rest = 0.5 And (more Or m - 2 * Int(m / 2) = 1)) Then m = m + 1
	BigNumberLimbs = sign * m * 2# ^ k
End Function`,
	),
};
