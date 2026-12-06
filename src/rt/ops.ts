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
	VbaRuntimeError,
	xor,
	type Value,
	type VbaLimits,
	type VbaLocale,
} from 'vba-interpreter/runtime';

type Arith = (a: Value, b: Value, strict: boolean) => Value;
type Rel = (a: Value, b: Value, mode: number) => Value;
type Logic = (a: Value, b: Value) => Value;

export class Operators {
	readonly add: Arith;
	readonly sub: Arith;
	readonly mul: Arith;
	readonly div: Arith;
	readonly idiv: Arith;
	readonly mod: Arith;
	readonly pow: Logic;
	readonly neg: (a: Value, strict: boolean) => Value;
	readonly cat: Logic;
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
	readonly not: (a: Value) => Value;
	readonly like: (a: Value, b: Value, text: boolean) => Value;
	readonly is: Logic = is;
	/** The truth of an If/While/Until condition. */
	readonly cond: (v: Value) => boolean;
	/** `Select Case` and typed comparisons: -1, 0, 1 or null for Null. */
	readonly cmp: (a: Value, b: Value, mode: number) => number | null;

	constructor(
		private readonly loc: VbaLocale,
		private readonly limits: VbaLimits,
	) {
		const l = loc;
		this.add = (a, b, s) => add(a, b, s, l);
		this.sub = (a, b, s) => sub(a, b, s, l);
		this.mul = (a, b, s) => mul(a, b, s, l);
		this.div = (a, b, s) => div(a, b, s, l);
		this.idiv = (a, b, s) => idiv(a, b, s, l);
		this.mod = (a, b, s) => mod(a, b, s, l);
		this.pow = (a, b) => pow(a, b, l);
		this.neg = (a, s) => neg(a, s, l);
		this.cat = (a, b) => cat(a, b, l, limits);
		this.eq = (a, b, m) => eq(a, b, m, l);
		this.ne = (a, b, m) => ne(a, b, m, l);
		this.lt = (a, b, m) => lt(a, b, m, l);
		this.le = (a, b, m) => le(a, b, m, l);
		this.gt = (a, b, m) => gt(a, b, m, l);
		this.ge = (a, b, m) => ge(a, b, m, l);
		this.and = (a, b) => and(a, b, l);
		this.or = (a, b) => or(a, b, l);
		this.xor = (a, b) => xor(a, b, l);
		this.eqv = (a, b) => eqv(a, b, l);
		this.imp = (a, b) => imp(a, b, l);
		this.not = (a) => not(a, l);
		this.like = (a, b, text) => like(a, b, text, l, limits);
		this.cond = (v) => cond(v, l);
		this.cmp = (a, b, m) => cmp(a, b, m, l);
	}

	/** `a & b` on two raw Strings, within the string length limit (error 14). */
	readonly catS = (a: string, b: string): string => {
		checkStringLength(a.length + b.length, this.limits);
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
	readonly cmpS = (a: string, b: string, text: boolean): number => strCompare(a, b, text, this.loc);

	/** `And`/`Or` on raw Booleans: both operands are already evaluated (no short circuit). */
	readonly band = (a: boolean, b: boolean): boolean => a && b;
	readonly bor = (a: boolean, b: boolean): boolean => a || b;
}
