// The VBA statements that change a string in place (`Mid(s, i, n) = x`, `LSet s = x`,
// `RSet s = x`) as functions returning the new string, and the late-bound accesses translated
// code cannot type: `v(i)` on a Variant (an array element or an object's default member), and
// `For Each` over anything enumerable. `stores.ts` has the late-bound assignments.
import {
	VbaRuntimeError,
	VT,
	add,
	alignString,
	letAs,
	vInt,
	given,
	midAssign,
	midBAssign,
	noMember,
	notSupported,
	placeArgs,
	scalar,
	toInt,
} from 'vba-interpreter/runtime';
import { DEFAULT_GET, DISPATCH_PREFIX, NEW_ENUM } from '../bridge/names';
import { arrayStore, readElement } from './array-store';
import { CLng } from './library-text';
import { hostArgument, memberArguments } from './late-args';
import { dispatchName, find, read } from './lookup';
import { Collection } from './objects';
import { NamedArgument, runtimeObject, splitArguments } from './runtime-object';
import { hostReference } from './lifetime';
import { session } from './session';
import { elementRef, ref, refItem, type Ref } from './types';
import {
	codec,
	fromValue,
	fromVariant,
	fromStored,
	toValue,
	typedResult,
	type Variant,
} from './values';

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

/**
 * `v(i, j)` decided at run time: an element of an array, else the default member (`Item`,
 * `Value`) of an object called with the arguments. Error 438 when the object has neither.
 */
export function vbIndex(target: Variant, ...indices: Variant[]): Variant {
	const bridge = runtimeObject(target);
	if (bridge) return bridge.invoke('get', '', indices);
	const array = arrayStore(target);
	if (array) {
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
		return typeof m === 'function'
			? invokeMember(target, name, m, indices)
			: indices.length === 0
				? (m as Variant)
				: vbIndex(m as Variant, ...indices);
	}
	if (target === null) throw new VbaRuntimeError(91);
	throw new VbaRuntimeError(13);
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
	if (isScalar(target)) throw new VbaRuntimeError(424);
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
	// Only an array or an object can take the arguments a field does not have.
	if (!Array.isArray(m) && isScalar(m as Variant)) throw new VbaRuntimeError(450);
	return vbIndex(m as Variant, ...args.map(hostArgument));
}

export function invokeMember(
	target: object,
	name: string,
	method: Function,
	args: Variant[],
): Variant {
	return Reflect.apply(
		method,
		target,
		memberArguments(target, name, args).map((arg) => hostReference(target, arg)),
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

/**
 * `For Each x In obj`: arrays and iterables as they are. An unallocated array raises 92, Nothing 91
 * and a value without elements 13, 424 or 438. With inline Resume Next, a simple control variable
 * retains its value and the body runs once on the broken loop.
 */
export function each(target: Variant, resumeItem?: readonly [Variant]): Iterable<Variant> {
	try {
		return elementsOf(target);
	} catch (error) {
		if (!resumeItem || !(error instanceof VbaRuntimeError)) throw error;
		session().err.capture(error);
		return resumeItem;
	}
}

function elementsOf(target: Variant): Iterable<Variant> {
	const bridge = runtimeObject(target);
	if (bridge) return bridge.each();
	const store = arrayStore(target);
	if (store?.rank === 0) throw new VbaRuntimeError(92);
	if (Array.isArray(target) || store) return target as Iterable<Variant>;
	if (target === undefined || toValue(target).vt === VT.Null) throw new VbaRuntimeError(424);
	if (target !== null && isScalar(target)) throw new VbaRuntimeError(13);
	needsObject(target, '_NewEnum');
	const name = dispatchName(target, NEW_ENUM);
	const values = name ? vbMember(target, name) : target;
	if (values !== null && typeof values === 'object' && Symbol.iterator in values)
		return values as Iterable<Variant>;
	return noMember('_NewEnum');
}

/** Round the selector once, then validate the range for computed jumps. */
export function onBranch(value: Variant): number {
	const index = toInt(scalar(toValue(value)), session());
	if (index < 0 || index > 255) throw new VbaRuntimeError(5);
	return index;
}

/** `Return` after `GoSub`: the place to continue at; error 3 when no GoSub is pending. */
export function popReturn(stack: Pick<string[], 'pop'>): string {
	const to = stack.pop();
	if (to === undefined) throw new VbaRuntimeError(3);
	return to;
}

/** Next adds the frozen Step to the value currently in the loop variable. */
export function nextCounter(
	counter: Variant,
	type:
		| 'Byte'
		| 'Integer'
		| 'Long'
		| 'Single'
		| 'Date'
		| 'Variant'
		| 'Currency'
		| 'LongLong'
		| 'LongPtr'
		| 'Decimal',
	step?: Variant,
): Variant {
	const s = session();
	const delta = arguments.length === 2 ? vInt(1) : toValue(step);
	const value = toValue(counter);
	if (type === 'Variant') return fromVariant(add(value, delta, false, s));
	const vt = type === 'LongPtr' ? VT.LongLong : VT[type];
	const exact =
		type === 'Currency' || type === 'LongLong' || type === 'LongPtr' || type === 'Decimal';
	const next = add(exact ? letAs(vt, value, s) : value, delta, true, s);
	return fromStored(letAs(vt, next, s));
}
