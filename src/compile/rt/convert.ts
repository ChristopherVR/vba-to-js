// Conversions between the two representations generated code uses: raw JavaScript primitives for
// variables whose declared type allows it (Integer, Long, Double as numbers, String as a string,
// Boolean as a boolean) and runtime `Value`s for everything else. Every conversion follows the
// runtime's Let-coercion rules, so a typed fast path behaves exactly like the generic path.
import {
	checkDbl,
	fixLen,
	letAs,
	roundEven,
	scalar,
	toBool,
	toDbl,
	toInt,
	toLng,
	toStr,
	VbaRuntimeError,
	vDbl,
	vSng,
	type Value,
	type VbaEnv,
} from 'vba-interpreter/runtime';

const INT_MIN = -32_768;
const INT_MAX = 32_767;
const LNG_MIN = -2_147_483_648;
const LNG_MAX = 2_147_483_647;

const overflow = (): never => {
	throw new VbaRuntimeError(6);
};

/** A declared Double as a Single, infinite past its range: the store comes before the error. */
export const narrowed = (x: number): Value => vSng(x);

/** Raises error 6 for the infinite number `narrowed` gave. */
export function checkSingle(v: Value): Value {
	if (v.vt === 4 && !Number.isFinite(v.v)) throw new VbaRuntimeError(6);
	return v;
}

/** Raw conversions bound to one environment (the session: locale, limits and clock). */
export class Conversions {
	constructor(private readonly loc: VbaEnv) {}

	/** Value -> Integer. */
	readonly toInt = (v: Value): number =>
		v.vt === 2 ? v.v : toInt(v.vt === 9 ? scalar(v) : v, this.loc);
	/** Value -> Long. */
	readonly toLng = (v: Value): number =>
		v.vt === 3 || v.vt === 2 ? v.v : toLng(v.vt === 9 ? scalar(v) : v, this.loc);
	/** Value -> Double. */
	readonly toDbl = (v: Value): number =>
		v.vt === 5 ? v.v : toDbl(v.vt === 9 ? scalar(v) : v, this.loc);
	/** Value -> String. */
	readonly toStr = (v: Value): string =>
		v.vt === 8 ? v.v : toStr(v.vt === 9 ? scalar(v) : v, this.loc);
	/** Value -> Boolean. */
	readonly toBool = (v: Value): boolean =>
		v.vt === 11 ? v.v : toBool(v.vt === 9 ? scalar(v) : v, this.loc);
	/** Let-coercion to a declared type (`VT.*`). */
	/** `typed`: the source is a literal or declared non-Variant (only changes Date range errors). */
	/** A value stored in a Single. A Double that rounds to its largest number is in range. */
	readonly letSng = (v: Value): Value => {
		if (v.vt === 5 && Number.isFinite(v.v)) return checkSingle(narrowed(v.v));
		return letAs(4, v, this.loc);
	};
	readonly letAs = (vt: number, v: Value, typed = false): Value => letAs(vt, v, this.loc, typed);

	/** A JS double stored into an Integer: rounded half to even, error 6 out of range. */
	readonly dToInt = (x: number): number => {
		if (!(x >= INT_MIN - 0.5 && x <= INT_MAX + 0.5)) overflow();
		const r = roundEven(x);
		return r < INT_MIN || r > INT_MAX ? overflow() : r + 0;
	};
	/** A JS double stored into a Long. */
	readonly dToLng = (x: number): number => {
		if (!(x >= LNG_MIN - 0.5 && x <= LNG_MAX + 0.5)) overflow();
		const r = roundEven(x);
		return r < LNG_MIN || r > LNG_MAX ? overflow() : r + 0;
	};
	/** An Integer result of integer arithmetic: error 6 out of range (strict operands). */
	readonly ckInt = (x: number): number => (x < INT_MIN || x > INT_MAX ? overflow() : x + 0);
	/** A Long result of integer arithmetic. */
	readonly ckLng = (x: number): number => (x < LNG_MIN || x > LNG_MAX ? overflow() : x + 0);
	/** A Double result: error 6 for an infinity or NaN. */
	readonly ckDbl = (x: number): number => {
		if (Number.isNaN(x)) overflow();
		return checkDbl(x);
	};
	/** A Double as VBA prints it (`CStr`), under the locale. */
	readonly numStr = (x: number): string => toStr(vDbl(x), this.loc);
	/** A Boolean as VBA's String conversion writes it. */
	readonly boolStr = (b: boolean): string => (b ? 'True' : 'False');
	/** A String converted to Double (error 13 when it is not numeric). */
	readonly strNum = (s: string): number => toDbl({ vt: 8, v: s }, this.loc);
	/** `String * n` stores. */
	readonly fixLen = (s: string, n: number): string => fixLen(s, n);
	/** A Boolean as a number (True is -1). */
	readonly boolNum = (b: boolean): number => (b ? -1 : 0);
}
