// The VBA statements that change a string in place (`Mid(s, i, n) = x`, `LSet s = x`,
// `RSet s = x`) as functions returning the new string, and the late-bound accesses translated
// code cannot type: `v(i)` on a Variant (an array element or an object's default member),
// `obj = v` through a default member, and `For Each` over anything enumerable.
import {
	VbaRuntimeError,
	VT,
	add,
	alignString,
	letAs,
	vInt,
	given,
	letDefault,
	midAssign,
	midBAssign,
	noMember,
	notSupported,
	placeArgs,
	scalar,
	toDbl,
	toInt,
	type VbaArray,
} from 'vba-interpreter/runtime';
import { DEFAULT_GET, DEFAULT_LET, DEFAULT_SET, DISPATCH_PREFIX, NEW_ENUM } from '../bridge/names';
import { arrayStore, readElement } from './array-store';
import { CLng } from './library-text';
import { hostArgument, memberArguments, lateValue } from './late-args';
import { dispatchName, find, read } from './lookup';
import { Collection } from './objects';
import { NamedArgument, runtimeObject, splitArguments } from './runtime-object';
import { hostReference } from './lifetime';
import { session } from './session';
import { elementRef, ref, refItem, type Ref } from './types';
import { codec, fromValue, fromVariant, fromStored, toValue, type Variant } from './values';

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

/** Stores an already evaluated Let value in a statically bound array. */
export function vbStoreArray(value: unknown, target: unknown[], ...indices: number[]): void {
	elementRef(target, indices).value = value;
}

/** Early binding evaluates the right side before the receiver and property indices. */
export function vbStoreProperty<T>(value: T, store: (value: T) => void): void {
	store(value);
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
	if (target === null) throw new VbaRuntimeError(91);
	if (typeof target !== 'object') return noMember(name);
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
	if (typeof m === 'function') return invokeMember(target, found, m, args);
	if (args.length === 0) return m as Variant;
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

/** A default or named indexed property. Evaluate its arguments before the right side. */
export function vbStoreIndex(
	target: Variant,
	name: string,
	access: 'let' | 'set' | 'basic',
	...args: Variant[]
): void {
	const value = args.pop();
	if (access === 'basic') {
		const store = name === '' && arrayStore(target);
		if (store && (store.elemVt === VT.Object || store.elemVt === VT.Variant)) {
			if (store.elemVt === VT.Object && toValue(value).vt !== VT.Object)
				throw new VbaRuntimeError(424);
			elementRef(target, indexTuple(args)).value = value;
			return;
		}
		access = 'let';
	}
	const bridge = runtimeObject(target);
	if (bridge) {
		if (args.some((arg) => arg instanceof NamedArgument))
			return notSupported('Named property indices on a native object');
		return bridge.store(access, name, args.map(hostArgument), value);
	}
	if (target === null) throw new VbaRuntimeError(91);
	if (
		target instanceof Collection &&
		(!name || name.toLowerCase() === 'item') &&
		access === 'let'
	) {
		// Item is read-only. Let can still assign through the retrieved object's default member.
		if (args.length !== 1) throw new VbaRuntimeError(450);
		return vbLetDefault(target.Item(args[0]), value);
	}
	if (typeof target === 'object') {
		const setter = name
			? dispatchName(target, DISPATCH_PREFIX + access + ':' + name.toLowerCase())
			: dispatchName(target, access === 'let' ? DEFAULT_LET : DEFAULT_SET);
		if (setter) {
			const key = find(target, [setter], 'set') ?? noMember(name);
			const method = read(target, key);
			if (typeof method !== 'function') throw new VbaRuntimeError(450);
			Reflect.apply(method, target, memberArguments(target, key, [...args, value], true));
			return;
		}
		const getter = name
			? dispatchName(target, DISPATCH_PREFIX + 'get:' + name.toLowerCase())
			: dispatchName(target, DEFAULT_GET);
		if (
			name &&
			access === 'set' &&
			(getter || dispatchName(target, DISPATCH_PREFIX + 'let:' + name.toLowerCase()))
		)
			throw new VbaRuntimeError(450);
		if (getter) {
			// A read-only property may return an object with its own default Let.
			if (access === 'let') {
				const result = name ? vbCall(target, name, ...args) : vbIndex(target, ...args);
				if (toValue(result).vt === VT.Object) return vbLetDefault(result, value);
			}
			throw new VbaRuntimeError(451);
		}
	}
	const array = name === '' ? target : vbMember(target, name);
	if (arrayStore(array)) {
		elementRef(array, indexTuple(args.map(hostArgument))).value = value;
		return;
	}
	if (!name && isScalar(target)) throw new VbaRuntimeError(13);
	// `obj.Items("a") = v`: what a Property Get without parameters returns.
	if (name && toValue(array).vt === VT.Object)
		return vbStoreIndex(array, '', access, ...args, value);
	notSupported('Assignment through an indexed property');
}

/**
 * `obj.constructor` and the other names of JavaScript's own machinery (see `UNSAFE_MEMBERS`), read
 * as VBA reads a member of an object known only at run time: a property's value, or a method
 * called without arguments. Answers only for a member the object or its class defines, never
 * JavaScript's own and never a function that compiles code (error 438 otherwise).
 */
export const vbMember = (target: Variant, name: string): Variant => vbCall(target, name);

/** Stores into a member named like JavaScript's own machinery (see {@link vbMember}). */
export function vbSetMember(
	target: Variant,
	name: string,
	value: Variant,
	access: 'let' | 'set' = 'let',
): void {
	const bridge = runtimeObject(target);
	if (bridge) return bridge.store(access, name, [], value);
	if (target === null) throw new VbaRuntimeError(91);
	if (typeof target !== 'object') return void noMember(name);
	if (access === 'set' && dispatchName(target, DISPATCH_PREFIX + 'set:' + name.toLowerCase()))
		return vbStoreIndex(target, name, access, value);
	const setter = dispatchName(target, DISPATCH_PREFIX + 'alias:' + name.toLowerCase());
	const key = find(target, [setter ?? name], 'set') ?? noMember(name);
	if (!Reflect.set(target, key, hostReference(target, lateValue(target, value))))
		throw new VbaRuntimeError(access === 'set' ? 450 : 451);
}

/** `obj = value`: Let through the declared default setter or the host's conventional name. */
export function vbLetDefault(
	target: Variant,
	value: Variant,
	member?: string,
	result?: 'result',
): void {
	if (result && toValue(target).vt !== VT.Object) return;
	if (target === null) throw new VbaRuntimeError(91);
	const bridge = runtimeObject(target);
	if (bridge) return bridge.store('let', member ?? '', [], value);
	if (member === undefined) {
		const result = letDefault(toValue(target), toValue(value));
		if (result instanceof Promise) notSupported('Asynchronous default property');
		return;
	}
	vbSetMember(target, member, value);
}

/**
 * `For Each x In obj`: arrays and iterables as they are, error 438 otherwise.
 * An unallocated managed array raises 92. With inline Resume Next, a simple
 * control variable retains its value and the body runs once on the broken loop.
 */
export function each(target: Variant, resumeItem?: readonly [Variant]): Iterable<Variant> {
	const bridge = runtimeObject(target);
	if (bridge) return bridge.each();
	const store = arrayStore(target);
	if (store?.rank === 0) {
		const error = new VbaRuntimeError(92);
		if (!resumeItem) throw error;
		session().err.capture(error);
		return resumeItem;
	}
	if (store) return locking(store, target as Iterable<Variant>);
	if (Array.isArray(target)) return target;
	if (target !== null && typeof target === 'object') {
		const name = dispatchName(target, NEW_ENUM);
		if (name) {
			const values = vbMember(target, name);
			if (values !== null && typeof values === 'object' && Symbol.iterator in values)
				return values as Iterable<Variant>;
			return noMember('_NewEnum');
		}
	}
	if (target !== null && typeof target === 'object' && Symbol.iterator in target) return target;
	return noMember('_NewEnum');
}

/** Walks an array, which cannot be resized meanwhile (error 10). */
function* locking(store: VbaArray, items: Iterable<Variant>): Generator<Variant> {
	store.locked++;
	try {
		yield* items;
	} finally {
		store.locked--;
	}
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

/**
 * A bound of a For loop from a Variant, for JavaScript to compare: Empty is 0, a String its number
 * (`start` keeps it, as the counter does), and Null raises 94.
 */
export function loopBound(value: Variant, start?: 'start'): Variant {
	const v = scalar(toValue(value));
	if (v.vt === VT.Null) throw new VbaRuntimeError(94);
	if (v.vt === VT.Empty) return 0;
	if (v.vt !== VT.String) return value;
	const number = toDbl(v, session());
	return start ? value : number;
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
