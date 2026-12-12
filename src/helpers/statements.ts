// The VBA statements that change a string in place (`Mid(s, i, n) = x`, `LSet s = x`,
// `RSet s = x`) as functions returning the new string, and the late-bound accesses translated
// code cannot type: `v(i)` on a Variant (an array element or an object's default member),
// `obj = v` through a default member, and `For Each` over anything enumerable.
import { VbaRuntimeError, midAssign, midBAssign, noMember, toStr } from 'vba-interpreter/runtime';
import { arrayStore } from './array-store';
import { CLng } from './library-text';
import { find, read } from './lookup';
import { session } from './session';
import { ref, refItem, type Ref } from './types';
import { fromValue, toValue, type Variant } from './values';

const midSetter =
	(replace: typeof midAssign) =>
	(target: Variant, start: Variant, length: Variant, value: Variant): string =>
		fromValue(
			replace(
				toValue(target),
				toValue(start),
				length === undefined ? undefined : toValue(length),
				toValue(value),
				session(),
			),
		) as string;

/** `Mid(target, start[, length]) = value`: returns the new target. */
export const MidSet = midSetter(midAssign);

/** `MidB(target, start[, length]) = value`: uses one-based byte offsets. */
export const MidBSet = midSetter(midBAssign);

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
 * `v(i, j)` decided at run time: an element of an array, else the default member (`Item`,
 * `Value`) of an object called with the arguments. Error 438 when the object has neither.
 */
export function vbIndex(target: Variant, ...indices: Variant[]): Variant {
	const array = arrayStore(target);
	if (array) {
		// JS's chained brackets can produce a partial row or walk into a nested array.
		// One VBA argument list must address a single element of the current array.
		return fromValue(array.get(indexTuple(indices)));
	}
	if (Array.isArray(target)) {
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

/** Stores an already evaluated Let value in a statically bound array. */
export function vbStoreArray(value: unknown, target: unknown[], ...indices: number[]): void {
	refItem(target, ...indices).value = value;
}

/** A statically bound VBA member still requires an assigned object receiver. */
export function vbRequireObject<T>(target: T): NonNullable<T> {
	if (target == null) throw new VbaRuntimeError(91);
	return target;
}

/** VBA uses a single tuple of Long subscripts to access one array element. */
function indexTuple(indices: readonly Variant[]): number[] {
	if (indices.length === 0) throw new VbaRuntimeError(9);
	return indices.map((index) => CLng(index));
}

/** A late-bound index is a ByRef place only when it addresses one of our VBA arrays. */
export function refIndex(target: Variant, ...indices: Variant[]): Ref<Variant> {
	const array = arrayStore(target);
	if (!array) return ref(vbIndex(target, ...indices));
	const tuple = indexTuple(indices);
	// Validate before entering the callee, even if it never reads or writes the argument.
	array.offset(tuple);
	return refItem(target, ...tuple);
}

/**
 * `obj.Name(args)` on an object known only at run time: calls the method `Name`, or reads the
 * property and indexes it with the arguments (a Collection or an array). Error 438 when the
 * object has no such member.
 */
export function vbCall(target: Variant, name: string, ...args: Variant[]): Variant {
	if (target === null) throw new VbaRuntimeError(91);
	if (typeof target !== 'object') return noMember(name);
	const found = find(target, [name]) ?? noMember(name);
	const m = read(target, found);
	if (typeof m === 'function') return Reflect.apply(m, target, args) as Variant;
	return args.length === 0 ? (m as Variant) : vbIndex(m as Variant, ...args);
}

/**
 * `obj.constructor` and the other names of JavaScript's own machinery (see `UNSAFE_MEMBERS`), read
 * as VBA reads a member of an object known only at run time: a property's value, or a method
 * called without arguments. Answers only for a member the object or its class defines, never
 * JavaScript's own and never a function that compiles code (error 438 otherwise).
 */
export const vbMember = (target: Variant, name: string): Variant => vbCall(target, name);

/** Stores into a member named like JavaScript's own machinery (see {@link vbMember}). */
export function vbSetMember(target: Variant, name: string, value: Variant): void {
	if (target === null) throw new VbaRuntimeError(91);
	if (typeof target !== 'object') return void noMember(name);
	if (!Reflect.set(target, find(target, [name]) ?? noMember(name), value))
		throw new VbaRuntimeError(451);
}

/** `obj = value`: Let through the declared default setter or the host's conventional name. */
export function vbLetDefault(target: Variant, value: Variant, member?: string): void {
	if (typeof target !== 'object' || target === null) noMember('');
	const name = find(target, member === undefined ? ['Value', '_Default'] : [member]);
	if (name === undefined) noMember(member ?? '');
	Reflect.set(target, name, value);
}

/**
 * `For Each x In obj`: arrays and iterables as they are, error 438 otherwise.
 * An unallocated managed array raises 92. With inline Resume Next, a simple
 * control variable retains its value and the body runs once on the broken loop.
 */
export function each(target: Variant, resumeItem?: readonly [Variant]): Iterable<Variant> {
	const store = arrayStore(target);
	if (store?.rank === 0) {
		const error = new VbaRuntimeError(92);
		if (!resumeItem) throw error;
		session().err.capture(error);
		return resumeItem;
	}
	if (Array.isArray(target) || store) return target as Iterable<Variant>;
	if (target !== null && typeof target === 'object' && Symbol.iterator in target) return target;
	return noMember('_NewEnum');
}

/** Round the selector once, then validate the range for computed jumps. */
export function onBranch(value: Variant): number {
	const index = CLng(value);
	if (index < 0 || index > 255) throw new VbaRuntimeError(5);
	return index;
}

/** `Return` after `GoSub`: the place to continue at; error 3 when no GoSub is pending. */
export function popReturn(stack: string[]): string {
	const to = stack.pop();
	if (to === undefined) throw new VbaRuntimeError(3);
	return to;
}
