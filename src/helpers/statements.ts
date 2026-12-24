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
import { receive } from './references';
import { DEFAULT_GET, DISPATCH_PREFIX, FIELD_MEMBER, NO_RESULT } from '../bridge/names';
import { arrayStore, readElement } from './array-store';
import { CLng } from './library-text';
import { hostArgument, memberArguments } from './late-args';
import { defaultNames, dispatchName, find, isGetter, read } from './lookup';
import { Collection } from './objects';
import { NamedArgument, runtimeObject, splitArguments } from './runtime-object';
import { hostReference } from './lifetime';
import { session } from './session';
import { Converted } from './byref';
import { elementRef, type Ref } from './types';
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
		const names = defaultNames(target, DEFAULT_GET, ['Item', 'Value', '_Default']);
		const name = find(target, names) ?? noMember('');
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

/** Stands for Nothing in a call: error 91 once the arguments, or the value of a store, have run. */
const NOTHING_RECEIVER: object = new Proxy(Object.freeze({}), {
	get: () => () => {
		throw new VbaRuntimeError(91);
	},
	set: () => {
		throw new VbaRuntimeError(91);
	},
});

/**
 * The object of a call or a store. When arguments run code, VBA evaluates them before it finds that
 * the object is Nothing, JavaScript after; and an object made for the call terminates before the
 * other temporary objects of its statement.
 */
export function vbReceiver<T>(target: T): NonNullable<T> {
	receive(target);
	return target ?? (NOTHING_RECEIVER as NonNullable<T>);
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

/**
 * `obj.Name(args)` on an object known only at run time: calls the method `Name`, or reads the
 * property and indexes it with the arguments (a Collection or an array). Error 438 when the
 * object has no such member.
 */
export function vbCall(target: Variant, name: string, ...args: Variant[]): Variant {
	const bridge = runtimeObject(target);
	if (bridge) return bridge.invoke('get', name, args.map(hostArgument));
	return callMember(target, name, args, true);
}

/**
 * Whether a member of a class of the project has no parameters, so that the arguments it is given
 * are for the object it returns (`o.List(1)`). Error 451 for a Sub, which returns nothing; as a
 * statement, 438 for a variable and 450 for a Property Get and for arguments too many.
 */
export function takesNoArguments(
	target: object,
	key: string,
	args: readonly unknown[],
	value: boolean,
): boolean {
	const params = dispatchName(target, `${DISPATCH_PREFIX}params:${key.toLowerCase()}`);
	if (!value && params === FIELD_MEMBER) throw new VbaRuntimeError(438);
	if (!args.length || (params !== '' && params !== NO_RESULT && params !== FIELD_MEMBER))
		return false;
	if (!value) throw new VbaRuntimeError(450);
	if (params === NO_RESULT) throw new VbaRuntimeError(451);
	return true;
}

/** What such a member returned, which takes the arguments when it is an object. */
export function indexedResult(value: Variant): object {
	if (toValue(value).vt !== VT.Object) throw new VbaRuntimeError(451);
	return (value as object | null) ?? noMember('');
}

function callMember(target: Variant, name: string, args: Variant[], value: boolean): Variant {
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
	// A Property Get of a class of the project can only be read.
	if (!value && isGetter(target, found)) throw new VbaRuntimeError(450);
	const own = takesNoArguments(target, found, args, value);
	const m = read(target, found);
	if (typeof m === 'function') {
		if (!own) return typedResult(target, found, invokeMember(target, found, m, args));
		return vbIndex(indexedResult(invokeMember(target, found, m, [])), ...args.map(hostArgument));
	}
	if (args.length === 0) return typedResult(target, found, m);
	return vbIndex(own ? indexedResult(m) : indexable(m as Variant), ...args.map(hostArgument));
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

/** Whether `name` is a Sub or a Function of a class of the project. */
function isMethod(target: object, name: string): boolean {
	if (dispatchName(target, DISPATCH_PREFIX + 'get:' + name.toLowerCase())) return false;
	const found = find(target, [name]);
	return (
		found !== undefined && !isGetter(target, found) && typeof read(target, found) === 'function'
	);
}

/** `CallByName` with `vbMethod`, which finds no property, or `vbGet`, which finds no Sub or Function. */
export function checkCallType(
	target: object,
	name: string,
	method: boolean,
	args: readonly unknown[],
): void {
	const callable = isMethod(target, name);
	if (!method && callable) throw new VbaRuntimeError(450);
	const getter = dispatchName(target, DISPATCH_PREFIX + 'get:' + name.toLowerCase());
	const found = find(target, [getter ?? name]);
	if (found === undefined || !method) return;
	if (callable) return void takesNoArguments(target, found, args, false);
	const params = dispatchName(target, `${DISPATCH_PREFIX}params:${found.toLowerCase()}`);
	if (params === FIELD_MEMBER) throw new VbaRuntimeError(438);
	if (getter || isGetter(target, found)) throw new VbaRuntimeError(450);
}

/** A call of a member of `target` that `CallByName` was asked for. */
export function vbCallAs(target: object, name: string, method: boolean, args: Variant[]): Variant {
	checkCallType(target, name, method, args);
	return callMember(target, name, args, !method);
}

/** A late-bound call as a statement uses the object's Sub/Function dispatch. */
export function vbInvoke(target: Variant, name: string, ...args: Variant[]): void {
	const bridge = runtimeObject(target);
	if (bridge) bridge.invoke('call', name, args.map(hostArgument));
	else callMember(target, name, args, false);
}

/**
 * `obj.constructor` and the other names of JavaScript's own machinery (see `UNSAFE_MEMBERS`), read
 * as VBA reads a member of an object known only at run time: a property's value, or a method
 * called without arguments. Answers only for a member the object or its class defines, never
 * JavaScript's own and never a function that compiles code (error 438 otherwise).
 */
export const vbMember = (target: Variant, name: string): Variant => vbCall(target, name);
