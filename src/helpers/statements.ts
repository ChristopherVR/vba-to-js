// The VBA statements that change a string in place (`Mid(s, i, n) = x`, `LSet s = x`,
// `RSet s = x`) as functions returning the new string, and the late-bound accesses translated
// code cannot type: `v(i)` on a Variant (an array element or an object's default member),
// `obj = v` through a default member, and `For Each` over anything enumerable.
import { VbaRuntimeError, midAssign, noMember, toStr } from 'vba-interpreter/runtime';
import { isUnsafeMember } from '../bridge/names';
import { arrayStore } from './array-store';
import { session } from './session';
import { fromValue, toValue, type Variant } from './values';

/** `Mid(target, start[, length]) = value`: returns the new target (its length never changes). */
export const MidSet = (target: Variant, start: Variant, length: Variant, value: Variant): string =>
	fromValue(
		midAssign(
			toValue(target),
			toValue(start),
			length === undefined ? undefined : toValue(length),
			toValue(value),
			session(),
		),
	) as string;

/** `LSet target = value`: the value left-aligned in the target's length (cut or space-padded). */
export function LSet(target: string, value: Variant): string {
	const text = toStr(toValue(value), session());
	return text.length >= target.length ? text.slice(0, target.length) : text.padEnd(target.length);
}

/** `RSet target = value`: the value right-aligned in the target's length. */
export function RSet(target: string, value: Variant): string {
	const text = toStr(toValue(value), session());
	return text.length >= target.length ? text.slice(0, target.length) : text.padStart(target.length);
}

/**
 * Finds a member of an object by VBA's case-insensitive name: one the object or its class has,
 * never one of JavaScript's own (`constructor`, `__proto__`, what every object or function has).
 */
function find(target: object, names: readonly string[]): string | undefined {
	for (
		let o: object | null = target;
		o && o !== Object.prototype && o !== Function.prototype;
		o = Object.getPrototypeOf(o)
	) {
		const own = Object.getOwnPropertyNames(o);
		for (const name of names) {
			if (isUnsafeMember(name)) return undefined;
			const found = own.find((n) => n.toLowerCase() === name.toLowerCase());
			if (found !== undefined) return found;
		}
	}
	return undefined;
}

/**
 * `v(i, j)` decided at run time: an element of an array, else the default member (`Item`,
 * `Value`) of an object called with the arguments. Error 438 when the object has neither.
 */
export function vbIndex(target: Variant, ...indices: Variant[]): Variant {
	if (Array.isArray(target) || arrayStore(target)) {
		let out = target;
		for (const i of indices) out = out[i];
		return out;
	}
	if (typeof target === 'object' && target !== null) {
		const name = find(target, ['Item', 'Value', '_Default']) ?? noMember('');
		const m = (target as Record<string, unknown>)[name];
		return typeof m === 'function'
			? m.apply(target, indices)
			: indices.length === 0
				? m
				: vbIndex(m, ...indices);
	}
	return noMember('');
}

/**
 * `obj.Name(args)` on an object known only at run time: calls the method `Name`, or reads the
 * property and indexes it with the arguments (a Collection or an array). Error 438 when the
 * object has no such member.
 */
export function vbCall(target: Variant, name: string, ...args: Variant[]): Variant {
	if (typeof target !== 'object' || target === null) return noMember(name);
	const found = find(target, [name]) ?? noMember(name);
	const m = (target as Record<string, unknown>)[found];
	if (typeof m === 'function') return m.apply(target, args);
	return args.length === 0 ? m : vbIndex(m, ...args);
}

/**
 * `obj.constructor` and the other names of JavaScript's own machinery (see `UNSAFE_MEMBERS`):
 * read only when the object has such a member of its own making, error 438 otherwise.
 */
export function vbMember(target: Variant, name: string): Variant {
	if (typeof target !== 'object' || target === null) return noMember(name);
	return (target as Record<string, unknown>)[own(target, name)] as Variant;
}

/** Stores into a member named like JavaScript's own machinery (see {@link vbMember}). */
export function vbSetMember(target: Variant, name: string, value: Variant): void {
	if (typeof target !== 'object' || target === null) noMember(name);
	(target as Record<string, unknown>)[own(target as object, name)] = value;
}

/** `name` when `target` itself has it as an own data property, else error 438. */
function own(target: object, name: string): string {
	const d = Object.getOwnPropertyDescriptor(target, name);
	return d !== undefined && 'value' in d && name !== '__proto__' ? name : noMember(name);
}

/** `obj = value` on an object variable: Let through its default member (`Value`). */
export function vbLetDefault(target: Variant, value: Variant): void {
	if (typeof target !== 'object' || target === null) noMember('');
	const name = find(target, ['Value', '_Default']) ?? noMember('');
	(target as Record<string, unknown>)[name] = value;
}

/** `For Each x In obj`: arrays and iterables as they are, error 438 otherwise. */
export function each(target: Variant): Iterable<Variant> {
	if (Array.isArray(target) || arrayStore(target)) return target as Iterable<Variant>;
	if (target !== null && typeof target === 'object' && Symbol.iterator in target) return target;
	return noMember('_NewEnum');
}

/** `Return` after `GoSub`: the place to continue at; error 3 when no GoSub is pending. */
export function popReturn(stack: string[]): string {
	const to = stack.pop();
	if (to === undefined) throw new VbaRuntimeError(3);
	return to;
}
