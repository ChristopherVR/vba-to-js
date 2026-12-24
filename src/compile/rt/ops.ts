// VBA's operators for generated code: the runtime's operators bound to the session's locale and
// limits, plus raw fast paths for operands lowering knows are Integer, Long, Double, String or
// Boolean. A raw path must produce exactly what the generic operator would for those types.
import {
	add,
	and,
	cat,
	checkStringLength,
	cmp,
	cond,
	div,
	eq,
	toBool,
	eqv,
	ge,
	gt,
	idiv,
	imp,
	is,
	le,
	like,
	lt,
	mod,
	mul,
	ne,
	neg,
	not,
	or,
	pow,
	strCompare,
	sub,
	toDbl,
	vDate,
	VbaRuntimeError,
	xor,
	type CompareMode,
	type Value,
	type VbaEnv,
} from 'vba-interpreter/runtime';
import { COMPARISON_TYPINGS } from '../abi/comparison';

type Arith = (a: Value, b: Value, strict: boolean) => Value;
/** `mode` is the lowering's comparison flags: bit 0 Option Compare Text, then the typing's index. */
/** Text that is no Boolean differs from one and is greater, as beside a number (no error 13). */
function besideBoolean(a: Value, b: Value, env: VbaEnv): boolean | 'literal' {
	const text = a.vt === 8 ? a : b.vt === 8 ? b : undefined;
	if (!text) return true;
	try {
		toBool(text, env);
		return true;
	} catch {
		return 'literal';
	}
}

type Rel = (a: Value, b: Value, mode: number) => Value;
type Logic = (a: Value, b: Value, strict: boolean) => Value;

const compareOf = (mode: number): CompareMode => (mode & 1 ? 1 : 0);
const typedOf = (mode: number): (typeof COMPARISON_TYPINGS)[number] =>
	mode < 2 ? false : (COMPARISON_TYPINGS[mode >> 1] ?? false);

/** `a + b` (`sign` 1) or `a - b`, `b` a typed Date and `a` a typed number: a Date of any value. */
export function dateFrom(a: Value, b: Value, sign: 1 | -1, env: VbaEnv): Value {
	const serial = toDbl(a, env) + sign * toDbl(b, env);
	if (!Number.isFinite(serial)) throw new VbaRuntimeError(6);
	return vDate(serial);
}

export class Operators {
	readonly add: Arith;
	readonly sub: Arith;
	/** `a + b` and `a - b` of a number and a Date, both declared: Excel checks no range then. */
	readonly toDate: (a: Value, b: Value, sign: 1 | -1) => Value;
	readonly mul: Arith;
	readonly div: Arith;
	readonly idiv: Arith;
	readonly mod: Arith;
	readonly pow: (a: Value, b: Value) => Value;
	readonly neg: (a: Value, strict: boolean) => Value;
	readonly cat: (a: Value, b: Value) => Value;
	readonly eq: Rel;
	readonly ne: Rel;
	readonly lt: Rel;
	readonly le: Rel;
	readonly gt: Rel;
	readonly ge: Rel;
	readonly and: Logic;
	readonly or: Logic;
	readonly xor: Logic;
	readonly eqv: Logic;
	readonly imp: Logic;
	readonly not: (a: Value, strict: boolean) => Value;
	readonly like: (a: Value, b: Value, text: boolean) => Value;
	readonly is: (a: Value, b: Value) => Value = is;
	/** The truth of an If/While/Until condition. */
	readonly cond: (v: Value) => boolean;
	/** `Select Case` and typed comparisons: -1, 0, 1 or null for Null. */
	readonly cmp: (a: Value, b: Value, mode: number) => number | null;

	/** `env` is the session: locale, limits and clock of every value operation. */
	constructor(private readonly env: VbaEnv) {
		const e = env;
		this.toDate = (a, b, sign) => dateFrom(a, b, sign, e);
		const typing = (a: Value, b: Value, m: number) => {
			const typed = typedOf(m);
			return typed === 'boolean' ? besideBoolean(a, b, e) : typed;
		};
		const rel =
			(f: typeof eq): Rel =>
			(a, b, m) =>
				f(a, b, compareOf(m), typing(a, b, m), e);
		this.add = (a, b, s) => add(a, b, s, e);
		this.sub = (a, b, s) => sub(a, b, s, e);
		this.mul = (a, b, s) => mul(a, b, s, e);
		this.div = (a, b, s) => div(a, b, s, e);
		this.idiv = (a, b, s) => idiv(a, b, s, e);
		this.mod = (a, b, s) => mod(a, b, s, e);
		this.pow = (a, b) => pow(a, b, e);
		this.neg = (a, s) => neg(a, s, e);
		this.cat = (a, b) => cat(a, b, e);
		this.eq = rel(eq);
		this.ne = rel(ne);
		this.lt = rel(lt);
		this.le = rel(le);
		this.gt = rel(gt);
		this.ge = rel(ge);
		this.and = (a, b, s) => and(a, b, s, e);
		this.or = (a, b, s) => or(a, b, s, e);
		this.xor = (a, b, s) => xor(a, b, s, e);
		this.eqv = (a, b, s) => eqv(a, b, s, e);
		this.imp = (a, b, s) => imp(a, b, s, e);
		this.not = (a, s) => not(a, s, e);
		this.like = (a, b, text) => like(a, b, text ? 1 : 0, e);
		this.cond = (v) => cond(v, e);
		this.cmp = (a, b, m) => cmp(a, b, compareOf(m), typing(a, b, m), e);
	}

	/** `a & b` on two raw Strings, within the string length limit (error 14). */
	readonly catS = (a: string, b: string): string => {
		checkStringLength(a.length + b.length, this.env.limits);
		return a + b;
	};

	/** `a / b` on raw numbers: always a Double ([MS-VBAL] 5.6.9.3.5). */
	readonly divN = (x: number, y: number): number => {
		if (y === 0) throw new VbaRuntimeError(x === 0 ? 6 : 11);
		const r = x / y;
		if (!Number.isFinite(r)) throw new VbaRuntimeError(6);
		return r;
	};

	/** `a \ b` and `a Mod b` on raw Integer/Long operands (already rounded). */
	readonly idivN = (x: number, y: number): number => {
		if (y === 0) throw new VbaRuntimeError(11);
		return Math.trunc(x / y) + 0;
	};
	readonly modN = (x: number, y: number): number => {
		if (y === 0) throw new VbaRuntimeError(11);
		return (x % y) + 0;
	};

	/** Raw String comparison: -1, 0, 1; `text` for Option Compare Text. */
	readonly cmpS = (a: string, b: string, text: boolean): number => strCompare(a, b, text ? 1 : 0);

	/** `And`/`Or` on raw Booleans: both operands are already evaluated (no short circuit). */
	readonly band = (a: boolean, b: boolean): boolean => a && b;
	readonly bor = (a: boolean, b: boolean): boolean => a || b;
}
