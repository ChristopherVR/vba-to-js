// The VBA statements that change a string in place (`Mid(s, i, n) = x`, `LSet s = x`,
// `RSet s = x`) as functions returning the new string, and the late-bound accesses translated
// code cannot type: `v(i)` on a Variant (an array element or an object's default member).
// `stores.ts` has the late-bound assignments, `loops.ts` the loops.
import {
	VbaRuntimeError,
	VT,
	alignString,
	given,
	midAssign,
	midBAssign,
	noMember,
	notSupported,
	placeArgs,
} from 'vba-interpreter/runtime';
import { DEFAULT_GET, DISPATCH_PREFIX } from '../bridge/names';
import { arrayStore, readElement } from './array-store';
import { CLng } from './library-text';
import { hostArgument, memberArguments } from './late-args';
import { dispatchName, find, read } from './lookup';
import { Collection } from './objects';
import { NamedArgument, runtimeObject, splitArguments } from './runtime-object';
import { hostReference } from './lifetime';
import { session } from './session';
import { Converted, refItem } from './byref';
import { elementRef, ref, type Ref } from './types';
import { codec, fromValue, fromVariant, toValue, typedResult, type Variant } from './values';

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

/** Resolve and check the array slot before evaluating the remaining Mid arguments. */
export function refMidItem(array: Variant[], ...indices: number[]): Ref<Variant> {
	arrayStore(array)?.offset(indices);
	return elementRef(array, indices);
}

const midRefSetter =
	(replace: typeof MidSet) =>
	(target: Ref<Variant>, start: Variant, length: Variant, value: Variant): void => {
		target.value = replace(target.value, start, length, value);
	};

export const MidSetRef = midRefSetter(MidSet);
export const MidBSetRef = midRefSetter(MidBSet);

/** `LSet target = value`: the value left-aligned in the target's length (cut or space-padded). */
export function LSet(target: string, value: Variant): string {
	return fromValue(alignString(toValue(target), toValue(value), 'left', session())) as string;
}

/** `RSet target = value`: the value right-aligned in the target's length. */
export function RSet(target: string, value: Variant): string {
	return fromValue(alignString(toValue(target), toValue(value), 'right', session())) as string;
}

/** `LSet a(i) = value` and `RSet a(i) = value` for an element found once. */
export const LSetRef = (target: Ref<Variant>, value: Variant): void => {
	target.value = LSet(target.value as string, value);
};
export const RSetRef = (target: Ref<Variant>, value: Variant): void => {
	target.value = RSet(target.value as string, value);
};

/**
 * `v(i, j)` decided at run time: an element of an array, else the default member (`Item`,
 * `Value`) of an object called with the arguments. Error 438 when the object has neither.
 */
export function vbIndex(target: Variant, ...indices: Variant[]): Variant {
	const bridge = runtimeObject(target);
	if (bridge) return bridge.invoke('get', '', indices);
	const array = arrayStore(target);
	if (array) {
		if (!indices.length) return target; // `v()` is the whole array.
		// JS's chained brackets can produce a partial row or walk into a nested array.
		// One VBA argument list must address a single element of the current array.
		return fromVariant(readElement(array, indexTuple(indices)));
	}
	if (Array.isArray(target)) {
		let out = target;
		for (const i of indices) out = out[i];
		return out;
	}
	if (typeof target === 'object' && target !== null && !isScalar(target)) {
		const key = dispatchName(target, DEFAULT_GET);
		const name = find(target, key ? [key] : ['Item', 'Value', '_Default']) ?? noMember('');
		if (target instanceof Collection && indices.length !== 1) throw new VbaRuntimeError(450);
		const m = read(target, name);
		if (typeof m === 'function') return invokeMember(target, name, m, indices);
		return indices.length === 0 ? (m as Variant) : vbIndex(indexable(m as Variant), ...indices);
	}
	if (target === null) throw new VbaRuntimeError(91);
	throw new VbaRuntimeError(13);
}

/** What a member without parameters gives: only an array or an object takes arguments. */
export function indexable(value: Variant): Variant {
	if (!Array.isArray(value) && isScalar(value)) throw new VbaRuntimeError(450);
	return value;
}

/** A value that is neither an object nor an array (a number can carry its subtype in an object). */
export const isScalar = (v: Variant): boolean => {
	const { vt } = toValue(v);
	return vt !== VT.Object && vt < 8192;
};

/** The receiver of a late-bound member: error 91 for Nothing, 424 for a value that is no object. */
export function needsObject(target: Variant, name: string): asserts target is object {
	if (target === null) throw new VbaRuntimeError(91);
	if (typeof target === 'function') return noMember(name);
	if (toValue(target).vt !== VT.Object) throw new VbaRuntimeError(424);
}

/** The object of a late-bound call whose arguments run code: checked before they run. */
export function vbReceiver<T extends Variant>(target: T): NonNullable<T> {
	needsObject(target, '');
	return target;
}

/** A statically bound VBA member still requires an assigned object receiver. */
export function vbRequireObject<T>(target: T): NonNullable<T> {
	if (target == null) throw new VbaRuntimeError(91);
	return target;
}

/** VBA uses a single tuple of Long subscripts to access one array element. */
export function indexTuple(indices: readonly Variant[]): number[] {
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
	const bridge = runtimeObject(target);
	if (bridge) return bridge.invoke('get', name, args.map(hostArgument));
	needsObject(target, name);
	const hasNames = args.some((arg) => arg instanceof NamedArgument);
	const getter = dispatchName(target, DISPATCH_PREFIX + 'get:' + name.toLowerCase());
	if (target instanceof Collection) {
		args = args.map(hostArgument);
		const method = name.toLowerCase();
		const params =
			method === 'add'
				? ['item', 'key', 'before', 'after']
				: method === 'item' || method === 'remove'
					? ['index']
					: undefined;
		// Late-bound calls must reject missing or excess arguments before changing the collection.
		if (params && (args.length < 1 || args.length > params.length)) throw new VbaRuntimeError(450);
		if (hasNames) {
			const { positional, named } = splitArguments(args, codec);
			args = placeArgs(positional, named, params).map((v) =>
				given(v) ? fromVariant(v) : undefined,
			);
		}
	} else if (
		hasNames &&
		dispatchName(target, DISPATCH_PREFIX + 'params:' + (getter ?? name).toLowerCase()) === undefined
	)
		return notSupported('Named arguments on a native object');
	const found = find(target, [getter ?? name]) ?? noMember(name);
	const m = read(target, found);
	if (typeof m === 'function')
		return typedResult(target, found, invokeMember(target, found, m, args));
	if (args.length === 0) return typedResult(target, found, m);
	return vbIndex(indexable(m as Variant), ...args.map(hostArgument));
}

export function invokeMember(
	target: object,
	name: string,
	method: Function,
	args: Variant[],
): Variant {
	const converted = new Converted();
	return converted.during(() =>
		Reflect.apply(
			method,
			target,
			memberArguments(target, name, args, converted).map((arg) => hostReference(target, arg)),
		),
	) as Variant;
}

/** A late-bound call as a statement uses the object's Sub/Function dispatch. */
export function vbInvoke(target: Variant, name: string, ...args: Variant[]): void {
	const bridge = runtimeObject(target);
	if (bridge) bridge.invoke('call', name, args.map(hostArgument));
	else vbCall(target, name, ...args);
}

/**
 * `obj.constructor` and the other names of JavaScript's own machinery (see `UNSAFE_MEMBERS`), read
 * as VBA reads a member of an object known only at run time: a property's value, or a method
 * called without arguments. Answers only for a member the object or its class defines, never
 * JavaScript's own and never a function that compiles code (error 438 otherwise).
 */
export const vbMember = (target: Variant, name: string): Variant => vbCall(target, name);
