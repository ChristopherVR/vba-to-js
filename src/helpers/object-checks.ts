// What a variable or parameter that holds an object takes: the errors of a Set and of a call.
import { VbaRuntimeError, VT } from 'vba-interpreter/runtime';
import { toValue } from './values';

export type AnyClass = abstract new (...args: never[]) => object;

/**
 * A Set from a Variant or an Object accepts an object or Nothing and keeps the original reference.
 * `classes` are the ones the variable's declared type allows (error 13 for any other).
 */
export function setReference<T>(value: T): T;
export function setReference<T extends object>(
	value: unknown,
	...classes: readonly (abstract new (...args: never[]) => T)[]
): T;
export function setReference(value: unknown, ...classes: readonly AnyClass[]): unknown {
	const v = toValue(value);
	if (v.vt !== 9) throw new VbaRuntimeError(424);
	if (classes.length > 0 && v.v !== null && !classes.some((c) => value instanceof c))
		throw new VbaRuntimeError(13);
	return value;
}

/**
 * A Variant given for a parameter that takes an object: error 91 for Empty and 13 for any other
 * value that is no object, or for one that is of none of the `classes` the declared type allows.
 */
export function asObject<T>(value: unknown, ...classes: readonly AnyClass[]): T {
	const v = toValue(value);
	if (v.vt !== VT.Object) throw new VbaRuntimeError(v.vt === VT.Empty ? 91 : 13);
	return setReference(value, ...classes) as T;
}
