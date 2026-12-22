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
import { fromValue, fromVariant, toValue, type Variant } from './values';

type Arith = (a: Value, b: Value, strict?: boolean, env?: rt.VbaEnv) => Value;
type Relation = (
	a: Value,
	b: Value,
	compare?: rt.CompareMode,
	typed?: rt.ComparisonTyping,
	env?: rt.VbaEnv,
) => Value;

type NumericMode = 'variant' | 'typed';

const arith =
	(op: Arith) =>
	(a: Variant, b: Variant, mode?: NumericMode): Variant => {
		const result = op(toValue(a), toValue(b), mode === 'typed', session());
		return mode ? fromVariant(result) : fromValue(result);
	};

/**
 * What the declared types of two operands say about comparing a number with a text: `typed` reads
 * the text as the declared number, `string` compares both as text (a String against a Variant),
 * `literal` reads the text as a number if it is one (a Variant against a number as written).
 * Without it the operands are two Variants, where a number is less than any text.
 */
export type ComparisonForm = 'typed' | 'string' | 'literal';

const relation =
	(op: Relation) =>
	(
		a: Variant,
		b: Variant,
		compare: rt.CompareMode | ComparisonForm = 0,
		form: ComparisonForm | boolean = false,
	): Variant => {
		const [mode, how] = typeof compare === 'string' ? ([0, compare] as const) : [compare, form];
		return fromValue(op(toValue(a), toValue(b), mode, how === 'typed' ? true : how, session()));
	};

/** `a + b`. */
export const vbAdd = arith(rt.add);
/** `a - b`. */
export const vbSub = arith(rt.sub);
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
	(mode ? fromVariant : fromValue)(rt.pow(toValue(a), toValue(b), session()));
/** `-a`. */
export const vbNeg = (a: Variant, mode?: NumericMode): Variant =>
	(mode ? fromVariant : fromValue)(rt.neg(toValue(a), mode === 'typed', session()));

/** `a = b`; `vbTextCompare` for an Option Compare Text module, then a {@link ComparisonForm}. */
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

/** A TypeOf test against a project class, including its declared implementers. */
export function vbTypeOfProject(
	value: unknown,
	_name: string,
	classes: readonly (abstract new (...args: never[]) => object)[],
): boolean {
	const boxed = toValue(value);
	if (boxed.vt !== 9) throw new rt.VbaRuntimeError(424);
	if (boxed.v === null) throw new rt.VbaRuntimeError(91);
	return classes.some((constructor) => value instanceof constructor);
}

/** `TypeOf value Is Name` for a named class outside the project. */
export const vbTypeOfNamed = (value: unknown, name: string): boolean =>
	(typeof value === 'object' &&
		value !== null &&
		isForm(value) &&
		/^(msforms\.)?userform$/i.test(name)) ||
	rt.typeIs(toValue(value), name);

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
	(mode ? fromVariant : fromValue)(rt.not(toValue(a), mode === 'typed', session()));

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
