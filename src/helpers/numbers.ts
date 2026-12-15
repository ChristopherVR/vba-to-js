import { vCur, vLLng, VbaRuntimeError } from 'vba-interpreter/runtime';
import { fromStored, type Variant } from './values';

/** Carries the original VBA literal spelling for reverse translation. */
export function numericLiteral(value: number, spelling: string): number;
export function numericLiteral(value: number, spelling: string, mantissa: string): Variant;
export function numericLiteral(value: number, spelling: string, mantissa?: string): Variant {
	if (mantissa === undefined) return value;
	if (!/^-?\d{1,19}$/.test(mantissa)) throw new VbaRuntimeError(5);
	const exact = BigInt(mantissa);
	if (BigInt.asIntN(64, exact) !== exact) throw new VbaRuntimeError(6);
	const currency = spelling.endsWith('@');
	// An edit to the number takes precedence over the old literal.
	if (Number(exact) / (currency ? 10_000 : 1) !== value) return value;
	return fromStored(currency ? vCur(exact) : vLLng(exact));
}

/** Correct intermediate rounding in constant arithmetic. Keep edits to the TS expression. */
export function foldedDouble(expression: number, native: number | null, folded: number): number {
	const matches = native === null ? !Number.isFinite(expression) : expression === native;
	return matches ? folded : expression;
}
