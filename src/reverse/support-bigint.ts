// The support module's BigInt: whole numbers of any size. One of up to 28 digits is a Decimal, and
// VBA does its arithmetic; a larger one is an array of Long, its sign at -1 and then 24 bits in each
// item from the lowest, which only these procedures make (support-bigint-large.ts has the sums on
// it). A plain VBA operator raises an error on the array, so no digit can get lost.
import { LARGE_PROCEDURES } from './support-bigint-large';
import { P, type SupportProcedure } from './support-procedure';

export const BIGINT_PROCEDURES: Readonly<Record<string, SupportProcedure>> = {
	ToBigInt: P(
		['IsBig', 'BigDigits', 'BigPack', 'BigNegate'],
		`' BigInt(x): a whole number, or text that writes one (0x, 0o and 0b too). Up to 28 digits it is a
' Decimal, past that an array of its bits that the Big procedures read.
Public Function ToBigInt(ByVal value As Variant) As Variant
	Dim text As String, radix As Long, i As Long, limbs() As Long, x As Double, rest As Double
	If IsBig(value) Then
		ToBigInt = value
		Exit Function
	End If
	Select Case VarType(value)
		Case vbString
			text = value
			Do While Len(text) > 0
				If InStr(" " & vbTab & vbCr & vbLf, Left$(text, 1)) = 0 Then Exit Do
				text = Mid$(text, 2)
			Loop
			Do While Len(text) > 0
				If InStr(" " & vbTab & vbCr & vbLf, Right$(text, 1)) = 0 Then Exit Do
				text = Left$(text, Len(text) - 1)
			Loop
			radix = 10
			If LCase$(Left$(text, 2)) = "0x" Then radix = 16
			If LCase$(Left$(text, 2)) = "0o" Then radix = 8
			If LCase$(Left$(text, 2)) = "0b" Then radix = 2
			If radix <> 10 Then
				text = Mid$(text, 3)
				If text = "" Then text = "?"
			ElseIf text Like "[-+]?*" Then
				i = 1
			End If
			limbs = BigDigits(Mid$(text, i + 1), radix)
			ToBigInt = BigPack(limbs, 1)
			If i = 1 And Left$(text, 1) = "-" Then ToBigInt = BigNegate(ToBigInt)
		Case vbBoolean
			ToBigInt = CDec(Abs(value))
		Case vbByte, vbInteger, vbLong, 20
			ToBigInt = CDec(value)
		Case vbSingle, vbDouble, vbCurrency
			' CDec would keep 15 digits only.
			x = value
			If x <> Fix(x) Then Err.Raise 5, , "The number is no whole number, so it cannot be a BigInt"
			rest = Abs(x)
			ReDim limbs(0 To 42)
			Do While rest > 0
				limbs(i) = rest - Fix(rest / 16777216#) * 16777216#
				rest = Fix(rest / 16777216#)
				i = i + 1
			Loop
			ToBigInt = BigPack(limbs, IIf(x < 0, -1, 1))
		Case Else
			Err.Raise 13, , "The value cannot be a BigInt"
	End Select
End Function`,
	),
	IsBig: P(
		[],
		`' Whether a value is a BigInt.
Public Function IsBig(ByVal value As Variant) As Boolean
	If VarType(value) = vbDecimal Then
		IsBig = True
	ElseIf VarType(value) = vbArray + vbLong Then
		IsBig = LBound(value) = -1
	End If
End Function`,
	),
	BigAdd: P(
		['BigAddLimbs'],
		`' a + b of two BigInts.
Public Function BigAdd(ByVal a As Variant, ByVal b As Variant) As Variant
	If VarType(a) = vbDecimal And VarType(b) = vbDecimal Then
		BigAdd = a + b
		If Abs(BigAdd) < CDec("10000000000000000000000000000") Then Exit Function
	End If
	BigAdd = BigAddLimbs(a, b)
End Function`,
	),
	BigSubtract: P(
		['BigAdd', 'BigNegate'],
		`' a - b of two BigInts.
Public Function BigSubtract(ByVal a As Variant, ByVal b As Variant) As Variant
	BigSubtract = BigAdd(a, BigNegate(b))
End Function`,
	),
	BigNegate: P(
		[],
		`' -a of a BigInt.
Public Function BigNegate(ByVal a As Variant) As Variant
	If IsArray(a) Then a(-1) = -a(-1) Else a = CDec(0) - a
	BigNegate = a
End Function`,
	),
	BigMultiply: P(
		['BigMultiplyLimbs'],
		`' a * b of two BigInts.
Public Function BigMultiply(ByVal a As Variant, ByVal b As Variant) As Variant
	If VarType(a) = vbDecimal And VarType(b) = vbDecimal Then
		If Abs(CDbl(a)) * Abs(CDbl(b)) < 9.9E+27 Then
			BigMultiply = a * b
			Exit Function
		End If
	End If
	BigMultiply = BigMultiplyLimbs(a, b)
End Function`,
	),
	BigDivide: P(
		['BigDivideLimbs'],
		`' a / b of two BigInts: the whole part of the quotient, and what is left over.
Public Function BigDivide(ByVal a As Variant, ByVal b As Variant, Optional ByRef remainder As Variant) As Variant
	Dim q As Variant
	If VarType(b) = vbDecimal Then
		If b = 0 Then Err.Raise 11
	End If
	If VarType(a) = vbDecimal And VarType(b) = vbDecimal Then
		q = Fix(a / b)
		' The quotient is rounded to 28 digits, which can carry it to the next whole number.
		If Abs(q * b) > Abs(a) Then q = q - Sgn(a) * Sgn(b)
		remainder = a - q * b
		BigDivide = q
	Else
		BigDivide = BigDivideLimbs(a, b, remainder)
	End If
End Function`,
	),
	BigRemainder: P(
		['BigDivide'],
		`' a % b of two BigInts.
Public Function BigRemainder(ByVal a As Variant, ByVal b As Variant) As Variant
	Dim q As Variant, r As Variant
	q = BigDivide(a, b, r)
	BigRemainder = r
End Function`,
	),
	BigPower: P(
		['BigMultiply'],
		`' a ** n of two BigInts.
Public Function BigPower(ByVal a As Variant, ByVal n As Variant) As Variant
	Dim k As Long
	If IsArray(n) Then Err.Raise 6
	If n < 0 Then Err.Raise 5, , "The exponent of a BigInt cannot be negative"
	k = n
	BigPower = CDec(1)
	Do While k > 0
		If k Mod 2 = 1 Then BigPower = BigMultiply(BigPower, a)
		k = k \\ 2
		If k > 0 Then a = BigMultiply(a, a)
	Loop
End Function`,
	),
	BigShift: P(
		['BigMultiply', 'BigDivide', 'BigPower', 'BigSubtract', 'BigNegate'],
		`' a << n of two BigInts; a >> -n for a negative n.
Public Function BigShift(ByVal a As Variant, ByVal n As Variant) As Variant
	Dim q As Variant, r As Variant, negative As Boolean
	If IsArray(n) Then Err.Raise 6
	If n >= 0 Then
		BigShift = BigMultiply(a, BigPower(CDec(2), n))
	Else
		If IsArray(a) Then negative = a(-1) < 0 Else negative = a < 0
		q = BigDivide(a, BigPower(CDec(2), -n), r)
		If negative Then
			' The lost bits of a negative number round down.
			If IsArray(r) Then q = BigSubtract(q, CDec(1)) Else If r <> 0 Then q = BigSubtract(q, CDec(1))
		End If
		BigShift = q
	End If
End Function`,
	),
	BigNot: P(
		['BigSubtract', 'BigNegate'],
		`' ~a of a BigInt.
Public Function BigNot(ByVal a As Variant) As Variant
	BigNot = BigSubtract(BigNegate(a), CDec(1))
End Function`,
	),
	BigBits: P(
		['BigTwos', 'BigLimbs', 'BigPack'],
		`' a & b, a | b and a ^ b of two BigInts, on their bits in two's complement.
Public Function BigBits(ByVal a As Variant, ByVal op As String, ByVal b As Variant) As Variant
	Dim x() As Long, y() As Long, sx As Long, sy As Long, n As Long, i As Long
	x = BigLimbs(a, sx)
	y = BigLimbs(b, sy)
	n = IIf(UBound(x) > UBound(y), UBound(x), UBound(y)) + 1
	ReDim Preserve x(0 To n)
	ReDim Preserve y(0 To n)
	If sx < 0 Then BigTwos x
	If sy < 0 Then BigTwos y
	For i = 0 To n
		Select Case op
			Case "&": x(i) = x(i) And y(i)
			Case "|": x(i) = x(i) Or y(i)
			Case Else: x(i) = x(i) Xor y(i)
		End Select
	Next
	sx = 1
	If x(n) >= 8388608 Then
		BigTwos x
		sx = -1
	End If
	BigBits = BigPack(x, sx)
End Function`,
	),
	BigWrap: P(
		['BigBits', 'BigPower', 'BigSubtract', 'BigCompare'],
		`' BigInt.asUintN(bits, a), and BigInt.asIntN(bits, a) for a signed one.
Public Function BigWrap(ByVal bits As Long, ByVal a As Variant, ByVal signed As Boolean) As Variant
	BigWrap = BigBits(a, "&", BigSubtract(BigPower(CDec(2), CDec(bits)), CDec(1)))
	If signed And bits > 0 Then
		If BigCompare(BigWrap, BigPower(CDec(2), CDec(bits - 1))) >= 0 Then BigWrap = BigSubtract(BigWrap, BigPower(CDec(2), CDec(bits)))
	End If
End Function`,
	),
	BigCompare: P(
		['IsBig', 'ToBigInt', 'BigSubtract'],
		`' -1, 0 or 1 as a is less than, equal to or greater than b: BigInts, or one of them with a number.
Public Function BigCompare(ByVal a As Variant, ByVal b As Variant) As Long
	Dim d As Variant, x As Double, y As Double
	If Not IsBig(a) Then
		If VarType(a) <> vbString Then x = CDbl(a) - Int(CDbl(a)): a = Int(CDbl(a))
		a = ToBigInt(a)
	End If
	If Not IsBig(b) Then
		If VarType(b) <> vbString Then y = CDbl(b) - Int(CDbl(b)): b = Int(CDbl(b))
		b = ToBigInt(b)
	End If
	d = BigSubtract(a, b)
	If IsArray(d) Then BigCompare = d(-1) Else BigCompare = Sgn(d)
	If BigCompare = 0 Then BigCompare = Sgn(x - y)
End Function`,
	),
	BigSame: P(
		['IsBig', 'BigCompare'],
		`' a === b where one is a BigInt: only the same BigInt is equal to it.
Public Function BigSame(ByVal a As Variant, ByVal b As Variant) As Boolean
	If IsBig(a) And IsBig(b) Then BigSame = BigCompare(a, b) = 0
End Function`,
	),
	BigText: P(
		['BigTextLimbs'],
		`' The digits of a BigInt (b.toString(radix)).
Public Function BigText(ByVal value As Variant, Optional ByVal radix As Long = 10) As String
	If radix < 2 Or radix > 36 Then Err.Raise 5, , "The radix must be from 2 to 36"
	If radix = 10 And Not IsArray(value) Then BigText = CStr(value) Else BigText = BigTextLimbs(value, radix)
End Function`,
	),
	BigTexts: P(
		['BigText'],
		`' An array of BigInts as text, for Join.
Public Function BigTexts(ByVal values As Variant) As Variant
	Dim out As Variant, i As Long
	out = values
	For i = LBound(out) To UBound(out)
		If Not IsEmpty(out(i)) And Not IsNull(out(i)) Then out(i) = BigText(out(i))
	Next
	BigTexts = out
End Function`,
	),
	BigToNumber: P(
		['BigNumberLimbs'],
		`' Number(b) of a BigInt: the nearest Double.
Public Function BigToNumber(ByVal value As Variant) As Double
	If IsEmpty(value) Or IsNull(value) Then Err.Raise 13
	If Not IsArray(value) Then
		If Abs(value) < CDec("9007199254740992") Then
			BigToNumber = CDbl(value)
			Exit Function
		End If
	End If
	BigToNumber = BigNumberLimbs(value)
End Function`,
	),
	...LARGE_PROCEDURES,
};
