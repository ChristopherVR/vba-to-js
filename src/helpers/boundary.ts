// How a number leaves translated code for JavaScript. A LongLong, a Currency or a Decimal that a
// JavaScript number holds goes out as that number. One it cannot hold is never rounded in silence:
// it goes out exactly in a project translated with `exactNumbers` (`exact.ts` sets that up), and
// raises error 6 otherwise, unless `configureHelpers({ roundNumbers: true })` asks for rounding.
import {
	curToNumber,
	curToString,
	decToNumber,
	decToString,
	VbaRuntimeError,
	VT,
	type Value,
	type VNum,
} from 'vba-interpreter/runtime';
import { isProjectObject } from './lookup';
import { owners } from './references';
import { formHost } from './session';

export const boundary: {
	/** The exact form of a number, for projects that ask for one. */
	exact: ((value: Value) => unknown) | undefined;
} = { exact: undefined };

/** Whether an object is the project's own, or a Collection: it takes numbers as VBA holds them. */
export const keepsNumbers = (target: object): boolean =>
	owners.has(target) || isProjectObject(target);

/** `held`, which translated code holds for `value`, as an object known only at run time gets it. */
export const outgoing = (target: object, value: Value, held: unknown): unknown =>
	keepsNumbers(target)
		? held
		: (boundary.exact?.(value) ?? (isNumber(value) ? nativeNumber(value) : held));

const NUMBERS: ReadonlySet<number> = new Set([
	...[VT.Byte, VT.Integer, VT.Long, VT.LongLong],
	...[VT.Single, VT.Double, VT.Currency, VT.Decimal],
]);
const isNumber = (value: Value): value is VNum => NUMBERS.has(value.vt);

/** Fifteen digits always come back from a JavaScript number. */
const SAFE = 999_999_999_999_999n;
const within = (m: bigint): boolean => m >= -SAFE && m <= SAFE;

/** The exact value `m / 10^s` of a number that may have more digits than JavaScript's. */
function exactParts(v: VNum): readonly [m: bigint, s: number] | undefined {
	switch (v.vt) {
		case VT.LongLong:
			return [v.v, 0];
		case VT.Currency:
			return [v.v, 4];
		case VT.Decimal:
			return [v.v, v.s];
		default:
			return undefined;
	}
}

/** Whether `n`, written with the digits JavaScript gives it, is `m / 10^s`. */
function same(n: number, m: bigint, s: number): boolean {
	if (Number.isInteger(n)) return BigInt(n) * 10n ** BigInt(s) === m;
	const [digits = '0', exponent = '0'] = n.toExponential().split('e');
	const [whole = '0', fraction = ''] = digits.split('.');
	const scale = fraction.length - Number(exponent);
	const read = BigInt(whole + fraction);
	return scale >= s ? m * 10n ** BigInt(scale - s) === read : read * 10n ** BigInt(s - scale) === m;
}

/** The JavaScript number nearest to a VBA number. */
function nearest(v: VNum): number {
	switch (v.vt) {
		case VT.LongLong:
			return Number(v.v);
		case VT.Currency:
			return curToNumber(v.v);
		case VT.Decimal:
			return decToNumber({ m: v.v, s: v.s });
		default:
			return v.v;
	}
}

/** A number for JavaScript: error 6 where digits would be lost, but for a Decimal's last places. */
export function nativeNumber(v: VNum): number {
	const n = nearest(v);
	const parts = exactParts(v);
	if (!parts) return n;
	const [m, s] = parts;
	if (within(m) || formHost().roundNumbers || same(n, m, s)) return n;
	// The digits a quotient such as CDec(1) / 3 has past those of a Double: Office rounds them too.
	if (v.vt === VT.Decimal && m / 10n ** BigInt(s) !== m && within(m / 10n ** BigInt(s))) return n;
	const text = v.vt === VT.LongLong ? String(m) : v.vt === VT.Currency ? curToString(m) : undefined;
	throw new VbaRuntimeError(
		6,
		`Overflow: a JavaScript number cannot hold every digit of ${text ?? decToString({ m, s })}. ` +
			'Translate with exactNumbers and use the exact member, give CStr(...) or CDbl(...) in VBA, ' +
			'or allow rounding with configureHelpers({ roundNumbers: true })',
	);
}
