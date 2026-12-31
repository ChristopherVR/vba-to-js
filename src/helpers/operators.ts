// VBA's operators with Variant semantics, for operands the translator cannot type: the result
// type follows the operands, Empty reads as 0 or "", a String operand converts, and overflow
// raises error 6, all by calling the runtime's operator. Operands of a declared number, String or
// Boolean type use the native JavaScript operator instead, so most translated code never calls
// these.
//
// Comparisons preserve Null as a value; only a condition reads Null as False.
import * as rt from 'vba-interpreter/runtime';
import type { Value } from 'vba-interpreter/runtime';
import { isForm } from './form-registry';
import { session } from './session';
import { fromResult, fromValue, fromVariant, toValue, type Variant } from './values';

type Arith = (a: Value, b: Value, strict?: boolean, env?: rt.VbaEnv) => Value;
type Relation = (
	a: Value,
	b: Value,
	compare?: rt.CompareMode,
	typed?: rt.ComparisonTyping,
	env?: rt.VbaEnv,
) => Value;

/**
 * What a comparison of a Variant knows of its other operand: a String (`'string'`: both compare as
 * text), a number, a numeric constant or a Date (`'literal'`: numeric text compares as a number), or
 * a Boolean (`'boolean'`: its text may be the name of one).
 */
type OperandTyping = Extract<rt.ComparisonTyping, string> | 'boolean';

/**
 * How the operands are declared: some as a Variant, none (`'typed'`, `'strict'`), or none but with
 * an object whose default member is a Variant (`'object'`, `'value'`), which must be an object and
 * then widens as a Variant does. The result of the second of each pair is a plain number.
 */
type NumericMode = 'variant' | 'typed' | 'strict' | 'object' | 'value' | 'date';

const plus: Arith = (a, b, strict, env) => rt.add(a, b, strict, env);
const minus: Arith = (a, b, strict, env) => rt.sub(a, b, strict, env);

/** The sum or the difference of a number and a Date, unchecked. */
const wideDate = (op: Arith, a: Value, b: Value): Value => {
	const right = rt.toDbl(b, session());
	const serial = rt.toDbl(a, session()) + (op === minus ? -right : right);
	if (!Number.isFinite(serial)) throw new rt.VbaRuntimeError(6);
	return rt.vDate(serial);
};

const arith =
	(op: Arith) =>
	(a: Variant, b: Variant, mode?: NumericMode): Variant => {
		const result =
			mode === 'date'
				? wideDate(op, toValue(a), toValue(b))
				: op(operand(a, mode), operand(b, mode), isStrict(mode), session());
		return arithmeticResult(result, mode);
	};

/** Nothing in a Variant is no operand (error 13); an object variable without one is error 91. */
function operand(v: Variant, mode?: NumericMode): Value {
	const value = toValue(v);
	if (!(mode && mode !== 'variant') && value.vt === 9 && value.v === null)
		throw new rt.VbaRuntimeError(13);
	return value;
}

const arithmeticResult = (result: Value, mode?: NumericMode): Variant =>
	(mode && mode !== 'strict' && mode !== 'value' ? fromVariant : fromResult)(result);

/** Neither operand is a Variant: a String is read as a number, never as the name of a Boolean. */
const isStrict = (mode?: NumericMode): boolean => mode === 'typed' || mode === 'strict';

/** Text that is no Boolean differs from one and is greater, as beside a number (no error 13). */
function typingOf(
	typing: rt.ComparisonTyping | 'boolean',
	a: Variant,
	b: Variant,
): rt.ComparisonTyping {
	if (typing !== 'boolean') return typing;
	const text = [toValue(a), toValue(b)].find((v) => v.vt === 8);
	if (!text) return true;
	try {
		rt.toBool(text, session());
		return true;
	} catch {
		return 'literal';
	}
}

const relation =
	(op: Relation) =>
	(
		a: Variant,
		b: Variant,
		compare: rt.CompareMode | OperandTyping = 0,
		typed: rt.ComparisonTyping | 'boolean' = false,
	): Variant =>
		fromValue(
			typeof compare === 'string'
				? op(toValue(a), toValue(b), 0, typingOf(compare, a, b), session())
				: op(toValue(a), toValue(b), compare, typingOf(typed, a, b), session()),
		);

/** `a + b`. */
export const vbAdd = arith(plus);
/** `a - b`. */
export const vbSub = arith(minus);
/** `a * b`. */
export const vbMul = arith(rt.mul);
/** `a / b`. */
export const vbDiv = arith(rt.div);
/** `a \ b`: integer division of the operands rounded to whole numbers (error 11 for 0). */
export const IntDiv = arith(rt.idiv);
/** `a Mod b`: the remainder of the operands rounded to whole numbers (error 11 for 0). */
export const Mod = arith(rt.mod);
/** `a ^ b`. */
export const vbPow = (a: Variant, b: Variant, mode?: NumericMode): Variant =>
	(mode ? fromVariant : fromValue)(rt.pow(operand(a, mode), operand(b, mode), session()));
/** `-a`. */
export const vbNeg = (a: Variant, mode?: NumericMode): Variant =>
	arithmeticResult(rt.neg(operand(a, mode), isStrict(mode), session()), mode);

/** `a = b`; `vbTextCompare` for an Option Compare Text module, then what is known of the operands. */
export const vbEq = relation(rt.eq);
/** `a <> b`. */
export const vbNe = relation(rt.ne);
/** `a < b`. */
export const vbLt = relation(rt.lt);
/** `a <= b`. */
export const vbLe = relation(rt.le);
/** `a > b`. */
export const vbGt = relation(rt.gt);
/** `a >= b`. */
export const vbGe = relation(rt.ge);

/** Whether both Case range comparisons passed; the call evaluates both bounds in order. */
export function caseRangeMatches(lower: boolean, upper: boolean): boolean {
	return lower && upper;
}

/** VBA object identity. A ParamArray is also an array, not an object reference. */
export function vbIs(a: Variant, b: Variant): boolean {
	if (Array.isArray(a) || Array.isArray(b)) throw new rt.VbaRuntimeError(424);
	return rt.sameObject(toValue(a), toValue(b));
}

/** `TypeOf value Is Object` as in MS-VBAL 5.6.9.9, not a `TypeName` equality. */
export function vbTypeOfObject(value: unknown, isRecord = false): boolean {
	// A translated record and a ParamArray are JavaScript objects but not VBA instances.
	if (isRecord || Array.isArray(value)) return false;
	const boxed = toValue(value);
	// Non-object Variants do not match. For an unassigned object, typeIs raises 91.
	return boxed.vt === 9 && rt.typeIs(boxed, 'Object');
}

/** A TypeOf test against a project class, including its declared implementers: False for a
 * Variant that holds no object, error 91 for Nothing. */
export function vbTypeOfProject(
	value: unknown,
	_name: string,
	classes: readonly (abstract new (...args: never[]) => object)[],
): boolean {
	const boxed = toValue(value);
	if (boxed.vt !== 9) return false;
	if (boxed.v === null) throw new rt.VbaRuntimeError(91);
	return classes.some((constructor) => value instanceof constructor);
}

/** `TypeOf value Is Name` for a named class outside the project. */
export function vbTypeOfNamed(value: unknown, name: string): boolean {
	const form = typeof value === 'object' && value !== null && isForm(value);
	if (form && /^(msforms\.)?userform$/i.test(name)) return true;
	const boxed = toValue(value);
	return boxed.vt === 9 && rt.typeIs(boxed, name);
}

/** `a And b`: logical for Booleans, bitwise for numbers; both operands are evaluated. */
export const vbAnd = arith(rt.and);
/** `a Or b`. */
export const vbOr = arith(rt.or);
/** `a Xor b`. */
export const vbXor = arith(rt.xor);
/** `a Eqv b`. */
export const Eqv = arith(rt.eqv);
/** `a Imp b`. */
export const Imp = arith(rt.imp);
/** `Not a`. */
export const vbNot = (a: Variant, mode?: NumericMode): Variant =>
	arithmeticResult(rt.not(operand(a, mode), isStrict(mode), session()), mode);

/** `a & b & ...`: the operands as Strings, joined (Null reads as ""; all Null gives Null). */
export function Concat(...parts: Variant[]): Variant {
	let acc: Value = toValue(parts[0]);
	for (let i = 1; i < parts.length; i++) acc = rt.cat(acc, toValue(parts[i]), session());
	return fromValue(acc);
}

/** `s Like pattern`; Null propagates. Pass `vbTextCompare` for Option Compare Text. */
export const Like = (s: Variant, pattern: Variant, compare: rt.CompareMode = 0): Variant =>
	fromValue(rt.like(toValue(s), toValue(pattern), compare, session()));

/** A Variant as a condition (`If v Then`): Null is False, a String converts, error 13 otherwise. */
export const isTrue = (v: Variant): boolean => rt.cond(toValue(v), session());
