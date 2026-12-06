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

/** Prototypes whose members are JavaScript's own: a lookup stops before them. */
const BUILTIN_PROTOTYPES: ReadonlySet<object> = new Set(
	[
		Object.prototype,
		Function.prototype,
		Object.getPrototypeOf(async () => {}),
		Object.getPrototypeOf(function* () {}),
		Object.getPrototypeOf(async function* () {}),
	].filter((p): p is object => p !== null),
);

/**
 * Values no lookup returns, wherever they are found: the constructors that compile code, and the
 * functions that reach or redefine an object's machinery.
 */
const FORBIDDEN: ReadonlySet<unknown> = new Set<unknown>(
	[
		Function,
		Object.getPrototypeOf(async () => {}).constructor,
		Object.getPrototypeOf(function* () {}).constructor,
		Object.getPrototypeOf(async function* () {}).constructor,
		eval,
		Object,
		Reflect,
		...Object.getOwnPropertyNames(Object.prototype).map(
			(n) => Object.getOwnPropertyDescriptor(Object.prototype, n)?.value as unknown,
		),
		Function.prototype.call,
		Function.prototype.apply,
		Function.prototype.bind,
	].filter((v) => typeof v === 'function' || (typeof v === 'object' && v !== null)),
);

/** Error 438 when `value` is one of {@link FORBIDDEN}, else the value. */
function allowed<T>(value: T, name: string): T {
	return FORBIDDEN.has(value) ? noMember(name) : value;
}

/**
 * Whether `key`, found on `holder` while looking up a member of `target`, is the object's own
 * making rather than JavaScript's: `__proto__` only as a data property of the object itself, and
 * `constructor` not as the link a class's prototype keeps to the class.
 */
function isUserMember(target: object, holder: object, key: string): boolean {
	if (!isUnsafeMember(key)) return true;
	const d = Object.getOwnPropertyDescriptor(holder, key);
	if (d === undefined) return false;
	if (key === '__proto__') return holder === target && 'value' in d;
	if (key === 'constructor' && 'value' in d) {
		const v: unknown = d.value;
		return !(typeof v === 'function' && (v as { prototype?: unknown }).prototype === holder);
	}
	return true;
}

/**
 * Finds a member of an object by VBA's case-insensitive name: one the object or its class
 * defines, never one of JavaScript's own (`constructor`, `__proto__`, what every object or
 * function has). Returns the property key, or undefined.
 */
function find(target: object, names: readonly string[]): string | undefined {
	for (
		let o: object | null = target;
		o && !BUILTIN_PROTOTYPES.has(o);
		o = Object.getPrototypeOf(o)
	) {
		const own = Object.getOwnPropertyNames(o);
		for (const name of names) {
			const lower = name.toLowerCase();
			const found = own.find((n) => n.toLowerCase() === lower);
			if (found !== undefined && isUserMember(target, o, found)) return found;
		}
	}
	return undefined;
}

/** Reads member `key` of `target` (through its getter), refusing a forbidden value. */
function read(target: object, key: string): unknown {
	return allowed(Reflect.get(target, key), key);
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
		const m = read(target, name);
		return typeof m === 'function'
			? (Reflect.apply(m, target, indices) as Variant)
			: indices.length === 0
				? (m as Variant)
				: vbIndex(m as Variant, ...indices);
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
	const m = read(target, found);
	if (typeof m === 'function') return Reflect.apply(m, target, args) as Variant;
	return args.length === 0 ? (m as Variant) : vbIndex(m as Variant, ...args);
}

/**
 * `obj.constructor` and the other names of JavaScript's own machinery (see `UNSAFE_MEMBERS`):
 * read only when the object or its class defines such a member, never JavaScript's own and never a
 * function that compiles code (error 438 otherwise).
 */
export function vbMember(target: Variant, name: string): Variant {
	if (typeof target !== 'object' || target === null) return noMember(name);
	return read(target, find(target, [name]) ?? noMember(name)) as Variant;
}

/** Stores into a member named like JavaScript's own machinery (see {@link vbMember}). */
export function vbSetMember(target: Variant, name: string, value: Variant): void {
	if (typeof target !== 'object' || target === null) return void noMember(name);
	Reflect.set(target, find(target, [name]) ?? noMember(name), value);
}

/** `obj = value` on an object variable: Let through its default member (`Value`). */
export function vbLetDefault(target: Variant, value: Variant): void {
	if (typeof target !== 'object' || target === null) noMember('');
	const name = find(target, ['Value', '_Default']) ?? noMember('');
	Reflect.set(target, name, value);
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
