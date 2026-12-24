// The support module's whole-number arithmetic for BigInt, on Decimal values.
import { P, type SupportProcedure } from './support-procedure';

export const BIGINT_PROCEDURES: Readonly<Record<string, SupportProcedure>> = {
	ToBigInt: P(
		[],
		`' BigInt(x): a whole number as a Decimal (up to 28 digits).
Public Function ToBigInt(ByVal value As Variant) As Variant
	If VarType(value) = vbBoolean Then value = Abs(value)
	ToBigInt = CDec(value)
	If ToBigInt <> Fix(ToBigInt) Then Err.Raise 5, , "The number is no whole number, so it cannot be a BigInt"
End Function`,
	),
	BigDivide: P(
		[],
		`' a / b of two BigInts: the whole part of the quotient.
Public Function BigDivide(ByVal a As Variant, ByVal b As Variant) As Variant
	Dim q As Variant
	q = Fix(a / b)
	' The quotient is rounded to 28 digits, which can carry it to the next whole number.
	If Abs(q * b) > Abs(a) Then q = q - Sgn(a) * Sgn(b)
	BigDivide = q
End Function`,
	),
	BigRemainder: P(
		['BigDivide'],
		`' a % b of two BigInts.
Public Function BigRemainder(ByVal a As Variant, ByVal b As Variant) As Variant
	BigRemainder = a - BigDivide(a, b) * b
End Function`,
	),
	BigPower: P(
		[],
		`' a ** n of two BigInts.
Public Function BigPower(ByVal a As Variant, ByVal n As Variant) As Variant
	Dim i As Long
	If n < 0 Then Err.Raise 5, , "The exponent of a BigInt cannot be negative"
	BigPower = CDec(1)
	For i = 1 To n
		BigPower = BigPower * a
	Next
End Function`,
	),
};
