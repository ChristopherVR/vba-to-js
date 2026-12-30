// Assignments through an object known only at run time (`o.Name = v`, `o(i) = v`, `o = v`). A Let
// gives a place the value of an object, read through its default member, but a Property Let that
// takes a Variant or an object receives the object itself; a member of a class of the project
// converts what it is given to its declared type, which the class names in its metadata.
import { checkItemStore, itemTarget, unmarked, type Marked } from './item-store';
import { letDefault, noMember, notSupported, VbaRuntimeError, VT } from 'vba-interpreter/runtime';
import {
	DEFAULT_GET,
	DEFAULT_LET,
	DEFAULT_SET,
	DISPATCH_PREFIX,
	FIELD_MEMBER,
	STORED_FIELD,
	STORED_MEMBERS,
	STORED_OBJECT,
} from '../bridge/names';
import { Converted } from './byref';
import { arrayStore, classesOf } from './array-store';
import { isRecord, storeRecord } from './arrays';
import { boundary } from './boundary';
import { asVariant } from './implicit';
import { hostArgument, lateLet, lateValue, memberArguments } from './late-args';
import { hostReference } from './lifetime';
import { dispatchName, find, isClassMethod, memberClasses, read } from './lookup';
import { setReference } from './object-checks';
import { Collection } from './objects';
import { NamedArgument, runtimeObject } from './runtime-object';
import { indexTuple, isScalar, needsObject, vbCall, vbIndex, vbMember } from './statements';
import { elementRef } from './types';
import { fromStored, fromVariant, toValue, type Variant } from './values';

/**
 * How a value is stored. `basic` keeps an object, as plain Basic does; `value` is a Let whose
 * object an awaited helper has read already, which must not be read again.
 */
type Access = 'let' | 'set' | 'basic' | 'value';

const isObject = (value: Variant): boolean => toValue(value).vt === VT.Object;

/** What a Let gives a place that keeps no object: the value of an object. */
const letValue = (value: Variant): Variant => (isObject(value) ? asVariant(value) : value);

/** Stores an already evaluated Let value in a statically bound array. */
export function vbStoreArray(value: unknown, target: unknown[], ...indices: number[]): void {
	const place = elementRef(target, indices);
	if (isRecord(value)) {
		const held = place.value;
		if (isRecord(held)) return storeRecord(held, value);
	}
	place.value = value;
}

/**
 * Early binding evaluates the right side before the property indices. An object that something has
 * to be evaluated for comes first: `vbStoreProperty(Make(), v, (object, value) => ...)`.
 */
export function vbStoreProperty<const T>(value: T, store: (value: T) => void): void;
export function vbStoreProperty<O, T>(
	object: O,
	value: T,
	store: (object: O, value: T) => void,
): void;
export function vbStoreProperty(...args: unknown[]): void {
	const store = args.pop() as (...given: unknown[]) => void;
	store(...args);
}

/** Stores into an element of an array held in a Variant. */
function storeElement(
	target: Variant,
	args: readonly Variant[],
	value: Variant,
	access: Access,
): void {
	const indices = indexTuple(args);
	const place = elementRef<Variant>(target, indices);
	const store = arrayStore(target)!;
	const { elemVt } = store;
	if (access === 'set') setReference(value, ...classesOf(store));
	if (access !== 'set' && elemVt === VT.Object) return vbLetDefault(place.value, value);
	place.value = access === 'let' && elemVt === VT.Variant ? letValue(value) : value;
}

/** A default or named indexed property. Evaluate its arguments before the right side. */
export function vbStoreIndex(
	target: Variant,
	name: string,
	marked: Marked<Access>,
	...args: Variant[]
): void {
	const { access: how, reached } = unmarked<Access>(marked);
	const value = args.pop();
	const array = name === '' ? arrayStore(target) : undefined;
	if (array && how !== 'basic') return storeElement(target, args.map(hostArgument), value, how);
	const access = how === 'set' ? 'set' : 'let';
	if (how === 'basic') {
		if (array && (array.elemVt === VT.Object || array.elemVt === VT.Variant)) {
			if (array.elemVt === VT.Object && !isObject(value)) throw new VbaRuntimeError(424);
			elementRef(target, indexTuple(args)).value = value;
			return;
		}
	}
	const bridge = runtimeObject(target);
	if (bridge) {
		if (args.some((arg) => arg instanceof NamedArgument))
			return notSupported('Named property indices on a native object');
		return bridge.store(
			access,
			name,
			args.map(hostArgument),
			how === 'let' || how === 'basic' ? letValue(value) : value,
		);
	}
	if (target === null) throw new VbaRuntimeError(91);
	if (how === 'set' && !isObject(value))
		throw new VbaRuntimeError(
			name && typeof target === 'object' && !hasMember(target, name) ? 438 : 424,
		);
	if (target instanceof Collection && (!name || name.toLowerCase() === 'item')) {
		// Item is read-only: an object it gives takes the value, and for any other item error 424.
		checkItemStore(access, reached, args.length);
		const item = vbIndex(target, ...args.map(hostArgument));
		if (access === 'set') throw new VbaRuntimeError(424);
		return vbLetDefault(itemTarget(item, isObject(item), reached), value);
	}
	// A member read here is not read again: a Property Get may run code.
	let given: { readonly value: Variant } | undefined;
	if (typeof target === 'object') {
		const setter = name
			? dispatchName(target, DISPATCH_PREFIX + access + ':' + name.toLowerCase())
			: dispatchName(target, access === 'let' ? DEFAULT_LET : DEFAULT_SET);
		if (setter) {
			const key = find(target, [setter], 'set') ?? noMember(name);
			const method = read(target, key);
			if (typeof method !== 'function') throw new VbaRuntimeError(450);
			const converted = new Converted();
			converted.during(() =>
				Reflect.apply(
					method,
					target,
					memberArguments(target, key, [...args, value], converted, true),
				),
			);
			return;
		}
		const getter = name
			? dispatchName(target, DISPATCH_PREFIX + 'get:' + name.toLowerCase())
			: dispatchName(target, DEFAULT_GET);
		const lets = name && dispatchName(target, DISPATCH_PREFIX + 'let:' + name.toLowerCase());
		if (access === 'set' && (getter || lets)) throw new VbaRuntimeError(450);
		if (getter) {
			// A read-only property may return an object with its own default Let.
			if (access === 'let') {
				const result = name ? vbCall(target, name, ...args) : vbIndex(target, ...args);
				if (isObject(result)) return vbLetDefault(result, value);
			}
			throw new VbaRuntimeError(451);
		}
		// Plain JavaScript host method returning an object with a default property (e.g. Range("A1") = 42).
		if (access === 'let' && name !== '') {
			const found = find(target, [name]);
			if (found !== undefined) {
				const m = read(target, found);
				if (typeof m !== 'function') given = { value: m as Variant };
				else {
					const result = vbCall(target, name, ...args);
					if (isObject(result)) return vbLetDefault(result, value);
				}
			}
		}
	}
	const held = name === '' ? target : given ? given.value : vbMember(target, name);
	if (name && arrayStore(held)) return refuseIndices(target as object, name);
	if (name && typeof target === 'object' && ownsMember(target, name) && held instanceof Collection)
		throw new VbaRuntimeError(451);
	if (name && held !== null && typeof held === 'object' && !isScalar(held))
		return vbStoreIndex(held, '', how, ...args.map(hostArgument), value);
	if (!name && isScalar(target)) throw new VbaRuntimeError(13);
	// An object without a default member.
	if (!name) return noMember('');
	// Nothing, or a value that takes no arguments.
	if (held === null) throw new VbaRuntimeError(91);
	throw new VbaRuntimeError(typeof target === 'object' && ownsMember(target, name) ? 451 : 450);
}

/**
 * `o.List(1) = value` where `List` holds an array. Reading the member gives a copy, and a store hands
 * it arguments it does not take: error 450, or 451 for a property that can only be read.
 */
export function refuseIndices(target: object, name: string): never {
	const key = find(target, [name]) ?? name;
	let at: object | null = target;
	while (at && !Object.hasOwn(at, key)) at = Object.getPrototypeOf(at) as object | null;
	const found = at && Object.getOwnPropertyDescriptor(at, key);
	// A Property Get that waits is a method.
	const reads = found?.get ? !found.set : typeof found?.value === 'function';
	throw new VbaRuntimeError(reads || ownsMember(target, key) ? 451 : 450);
}

/** Whether an object has a member `name` in any form: a property with arguments has its own names. */
const hasMember = (target: object, name: string): boolean =>
	find(target, [name], 'set') !== undefined ||
	['get', 'let', 'set'].some(
		(kind) => dispatchName(target, `${DISPATCH_PREFIX}${kind}:${name.toLowerCase()}`) !== undefined,
	);

/** Whether `name` is a variable of a class of the project, or a property that takes no arguments. */
export function ownsMember(target: Variant, name: string): boolean {
	const params = dispatchName(target as object, `${DISPATCH_PREFIX}params:${name.toLowerCase()}`);
	return params === '' || params === FIELD_MEMBER;
}

/** How a class of the project stores into its member `name`. */
export function storedAs(target: object, name: string): string | undefined {
	const start = `${name.toLowerCase()}=`;
	const members = dispatchName(target, STORED_MEMBERS)?.split(',');
	return members?.find((m) => m.startsWith(start))?.slice(start.length);
}

/** The value a field or a Property of type `vt` receives, converted as VBA converts it. */
export function converted(vt: string, value: Variant): Variant {
	if (!vt) return value;
	const stored = lateLet(Number(vt), value);
	return boundary.exact ? fromVariant(stored) : fromStored(stored);
}

/** Stores a value that needs no conversion into the member `key`. */
function assignMember(target: object, key: string, value: Variant, access: 'let' | 'set'): void {
	// Collection has methods and Count, which only gives a value.
	if (target instanceof Collection) throw new VbaRuntimeError(438);
	if (isClassMethod(target, key)) throw new VbaRuntimeError(450);
	if (Reflect.set(target, key, hostReference(target, value))) return;
	if (access === 'set') throw new VbaRuntimeError(450);
	// Without a Property Let, the object that the Property Get returns takes the value.
	const held = read(target, key);
	if (!isObject(held)) throw new VbaRuntimeError(451);
	vbLetDefault(held, value);
}

/**
 * `obj.Name = value` on an object known only at run time. Members named like JavaScript's own
 * machinery are looked up as `vbMember` looks them up.
 */
export function vbSetMember(
	target: Variant,
	name: string,
	value: Variant,
	how: 'let' | 'set' | 'value' = 'let',
): void {
	const access = how === 'set' ? 'set' : 'let';
	const bridge = runtimeObject(target);
	if (bridge) {
		if (access === 'set') setReference(value);
		return bridge.store(access, name, [], how === 'let' ? letValue(value) : value);
	}
	needsObject(target, name);
	const lower = name.toLowerCase();
	if (dispatchName(target, `${DISPATCH_PREFIX}${access}:${lower}`))
		return vbStoreIndex(target, name, how, value);
	const key = memberKey(target, name);
	if (access === 'set') setReference(value);
	const as = storedAs(target, name);
	if (as === undefined) {
		// An object of the host: it takes plain JavaScript numbers, unless they lose digits.
		if (how === 'let') value = letValue(value);
		value = lateValue(target, value);
	} else if (as.startsWith(STORED_FIELD)) {
		const vt = as.slice(STORED_FIELD.length);
		if (vt && access === 'set' && as !== STORED_OBJECT) throw new VbaRuntimeError(451);
		if (as === STORED_OBJECT) {
			if (access === 'let') return vbLetDefault(read(target, key), value);
		} else value = vt || how !== 'let' ? converted(vt, value) : letValue(value);
	} else {
		const [kind = 'let', vt = ''] = as.split(':');
		if (kind !== access) {
			if (access === 'set') throw new VbaRuntimeError(450);
			// Without a Property Let, the object the property gives takes the value.
			const held = read(target, key);
			if (isObject(held)) return vbLetDefault(held, value);
			throw new VbaRuntimeError(451);
		}
		value = converted(vt, value);
	}
	if (access === 'set') setReference(value, ...memberClasses(target, name));
	assignMember(target, key, value, access);
}

/** The key of a member to store into: error 438 when there is none. */
function memberKey(target: object, name: string): string {
	const setter = dispatchName(target, `${DISPATCH_PREFIX}alias:${name.toLowerCase()}`);
	return find(target, [setter ?? name], 'set') ?? noMember(name);
}

/** What a store to something that can only be read assigns to: a Function's result, or a property. */
export type ReadResult = 'result' | 'property';

/** Whether a result takes a value: no object does not, which is error 451 for a property. */
export function takesValue(target: Variant, result: ReadResult | undefined): boolean {
	if (!result || toValue(target).vt === VT.Object) return true;
	if (result === 'property') throw new VbaRuntimeError(451);
	return false;
}

/** `obj = value`: Let through the declared default setter or the host's conventional name. */
export function vbLetDefault(
	target: Variant,
	value: Variant,
	member?: string,
	result?: ReadResult,
): void {
	if (!takesValue(target, result)) return;
	if (target === null) throw new VbaRuntimeError(91);
	const bridge = runtimeObject(target);
	if (bridge) return bridge.store('let', member ?? '', [], value);
	if (member === undefined) {
		const result = letDefault(toValue(target), toValue(value));
		if (result instanceof Promise) notSupported('Asynchronous default property');
		return;
	}
	if (typeof target !== 'object') return void noMember(member);
	assignMember(target, memberKey(target, member), lateValue(target, value), 'let');
}
