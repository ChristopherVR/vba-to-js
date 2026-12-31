// What a variable or parameter that holds an object takes: the errors of a Set and of a call.
import { VbaRuntimeError } from 'vba-interpreter/runtime';
import { toValue } from './values';

export type AnyClass = abstract new (...args: never[]) => object;

/**
 * A Set from a Variant or an Object accepts an object or Nothing and keeps the original reference.
 * `classes` are the ones the variable's declared type allows (error 13 for any other). A value that
 * is no object is error 424, and 13 for a variable declared a Variant.
 */
export function setReference<T>(value: T, ...declared: readonly 'Variant'[]): T;
export function setReference<T extends object>(
	value: unknown,
	...classes: readonly (abstract new (...args: never[]) => T)[]
): T;
export function setReference(
	value: unknown,
	...declared: readonly (AnyClass | 'Variant')[]
): unknown {
	const v = toValue(value);
	const classes = declared.filter((c) => c !== 'Variant');
	if (v.vt !== 9) throw new VbaRuntimeError(classes.length < declared.length ? 13 : 424);
	if (classes.length > 0 && v.v !== null && !classes.some((c) => value instanceof c))
		throw new VbaRuntimeError(13);
	return value;
}

/**
 * A Variant given for a parameter that takes an object: error 424 for a value that is no object (13
 * in a late-bound call), and 13 for one of none of the `classes` the declared type allows.
 */
export function asObject<T>(value: unknown, ...classes: readonly AnyClass[]): T {
	return setReference(value, ...classes) as T;
}

/**
 * Why a For Each variable declared as an object cannot take `item`, if so: 424 for a value that is no
 * object, 13 for one of another class. Either leaves the variable Nothing, but for a value given to
 * a variable of a class.
 */
export function refusedElement(
	item: unknown,
	classes: readonly AnyClass[],
): { readonly number: 13 | 424; readonly clears: boolean } | undefined {
	const v = toValue(item);
	if (v.vt !== 9) return { number: 424, clears: classes.length === 0 };
	if (classes.length === 0 || v.v === null || classes.some((c) => item instanceof c))
		return undefined;
	return { number: 13, clears: true };
}
