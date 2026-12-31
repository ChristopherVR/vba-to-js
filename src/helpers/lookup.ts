// How translated code finds a member of an object it cannot type: by VBA's case-insensitive name,
// among the members the object or its class defines, never among JavaScript's own. The tests are
// by shape, not by identity, so an object made in another realm (an iframe, a worker's structured
// clone, a `vm` context) stops at its own realm's prototypes too.
import { noMember, VbaRuntimeError } from 'vba-interpreter/runtime';
import {
	DEFAULT_GET,
	DISPATCH_PREFIX,
	FRIEND_METADATA,
	INTERFACE_MEMBERS,
	isUnsafeMember,
	MEMBER_CLASSES,
} from '../bridge/names';
import { formObjects, isForm } from './form-registry';

/** What the names of the fields start with that the translator adds to a class. */
const PROJECT_FIELD = '@vba:';

const protoOf = (o: object): object | null => Object.getPrototypeOf(o) as object | null;
const own = Object.getOwnPropertyDescriptor;

/** Whether `f` is a function the engine provides (its source reads `[native code]`). */
function isNative(f: unknown): boolean {
	try {
		return (
			typeof f === 'function' &&
			/\[native code\]\s*\}\s*$/.test(Function.prototype.toString.call(f))
		);
	} catch {
		return true;
	}
}

/**
 * Whether `o`, met while looking up a member of `target`, is one of JavaScript's own prototypes in
 * any realm, where a lookup stops: `Object.prototype` (no prototype of its own; an object of the
 * target's own made without one is a dictionary, not this), `Function.prototype` (callable,
 * inheriting from `Object.prototype`) and the prototypes of async and generator functions
 * (inheriting from `Function.prototype` without being callable).
 */
function isBuiltinPrototype(target: object, o: object): boolean {
	const up = protoOf(o);
	if (up === null) return o !== target || own(o, 'isPrototypeOf') !== undefined;
	if (typeof o === 'function') return protoOf(up) === null;
	return typeof up === 'function';
}

/**
 * Whether `holder` is the prototype of a class written in script (the translated project's, or
 * the host's): its `constructor` is a data property holding a function that is not the engine's
 * own (the link back to the class, or a method the class defines under that name).
 * `Array.prototype`, the iterator prototypes and the host's native prototypes are not.
 */
function isScriptClassPrototype(holder: object): boolean {
	const d = own(holder, 'constructor');
	return d !== undefined && 'value' in d && typeof d.value === 'function' && !isNative(d.value);
}

/**
 * Whether `key`, found on `holder` while looking up a member of `target`, is the object's own
 * making rather than JavaScript's. A name of JavaScript's machinery (`constructor`, `toString`,
 * in any case) counts only on the object itself or on a script class's prototype; `__proto__` only
 * as a data property of the object itself, and `constructor` only as a data property that is not
 * the link a prototype keeps to its class (an accessor `constructor`, as the iterator prototype
 * has, never counts).
 */
function isUserMember(target: object, holder: object, key: string): boolean {
	if (!isUnsafeMember(key)) return true;
	const d = own(holder, key);
	if (d === undefined) return false;
	if (holder !== target && !isScriptClassPrototype(holder)) return false;
	if (key === '__proto__') return holder === target && 'value' in d;
	if (key === 'constructor') {
		if (!('value' in d)) return false;
		const v: unknown = d.value;
		return !(typeof v === 'function' && (v as { prototype?: unknown }).prototype === holder);
	}
	return true;
}

/**
 * Finds a member of an object by VBA's case-insensitive names, tried in order: one the object or
 * its class defines, the exact spelling first among names differing only in case (a class's
 * `Constructor` property beside its `constructor` link). Returns the property key, or undefined.
 */
export function find(
	target: object,
	names: readonly string[],
	access: 'get' | 'set' = 'get',
): string | undefined {
	const own = findOwn(target, names, access);
	if (own !== undefined) return own;
	// The members a form module does not declare are its host object's.
	const object = formObjects.get(target);
	return object ? find(object, names, access) : undefined;
}

/** The method that runs when the last reference to `target` goes: UserForm_Terminate for a form. */
export const terminatorOf = (target: object): string | undefined =>
	findHandler(target, isForm(target) ? 'UserForm_Terminate' : 'Class_Terminate');

/** A method that VBA itself calls by name (an event handler), private or not. */
export function findHandler(target: object, name: string): string | undefined {
	const lower = name.toLowerCase();
	for (let o: object | null = target; o && !isBuiltinPrototype(target, o); o = protoOf(o)) {
		const key = Object.getOwnPropertyNames(o).find(
			(k) =>
				k.toLowerCase() === lower &&
				isUserMember(target, o as object, k) &&
				typeof own(o as object, k)?.value === 'function',
		);
		if (key !== undefined) return key;
	}
	return undefined;
}

/** {@link find} among the members the object or its class defines alone. */
export function findOwn(
	target: object,
	names: readonly string[],
	access: 'get' | 'set' = 'get',
): string | undefined {
	// Private interface implementations are callable only through the declared interface.
	const hidden = dispatchName(target, INTERFACE_MEMBERS)?.split(',');
	const friends = classField(target, FRIEND_METADATA);
	for (let o: object | null = target; o && !isBuiltinPrototype(target, o); o = protoOf(o)) {
		const keys = Object.getOwnPropertyNames(o);
		for (const name of names) {
			const lower = name.toLowerCase();
			if (hidden?.includes(lower)) continue;
			if (
				Array.isArray(friends) &&
				Object.keys(friends).some((key) => {
					const entry: unknown = own(friends, key)?.value;
					if (typeof entry !== 'string') return false;
					const member = entry.toLowerCase();
					return member === `method:${lower}` || member === `${access}:${lower}`;
				})
			)
				continue;
			const candidates = keys
				.filter((k) => k.toLowerCase() === lower)
				.sort((a, b) => Number(b === name) - Number(a === name));
			const found = candidates.find((k) => isUserMember(target, o as object, k));
			if (found !== undefined) return found;
		}
	}
	return undefined;
}

/**
 * The names an object's default member is looked up by when its class is not known (a host
 * object, or a translated class reached through a Variant), in order.
 */
const DEFAULT_MEMBER_NAMES: readonly string[] = ['_Default', 'Value', 'Item'];

/**
 * The names the default member of `target` can have: the one its class marks, none for a class of
 * the project that marks none, and `names`, the conventional ones, for an object of the host.
 */
export function defaultNames(
	target: object,
	field: string,
	names: readonly string[] = DEFAULT_MEMBER_NAMES,
): readonly string[] {
	const key = dispatchName(target, field) ?? (dispatchName(target, DEFAULT_GET) === '' ? '' : null);
	return key === null ? names : key ? [key] : [];
}

/** Read only a translated class's own metadata, never an instance's constructor property. */
function classField(target: object, field: string): unknown {
	const prototype = protoOf(target);
	if (!prototype) return undefined;
	const ctor: unknown = own(prototype, 'constructor')?.value;
	if (typeof ctor !== 'function' || own(ctor, 'prototype')?.value !== prototype) return undefined;
	return own(ctor, field)?.value;
}

export function dispatchName(target: object, field: string): string | undefined {
	const key = classField(target, field);
	return typeof key === 'string' ? key : undefined;
}

/** Classes of the project that say so themselves (`useExactNumbers`). */
export const projectClasses = new WeakSet<object>();

/** Whether the class of an object is one the translator wrote for late-bound code. */
export function isProjectObject(target: object): boolean {
	const ctor: unknown = protoOf(target) && own(protoOf(target)!, 'constructor')?.value;
	return (
		typeof ctor === 'function' &&
		(projectClasses.has(ctor) ||
			Object.getOwnPropertyNames(ctor).some((name) => name.startsWith(PROJECT_FIELD)))
	);
}

type AnyClass = abstract new (...args: never[]) => object;

/**
 * The classes that the type of a member of a translated class, or of parameter `at` of a method,
 * allows: none for any object.
 */
export function memberClasses(target: object, name: string, at?: number): readonly AnyClass[] {
	const list = classField(target, MEMBER_CLASSES);
	if (typeof list !== 'function') return [];
	const classes = list() as Readonly<Record<string, readonly AnyClass[]>>;
	const key = name.toLowerCase();
	return own(classes, at === undefined ? key : `${key}:${at}`)?.value ?? [];
}

/** In this realm: the constructors that compile code and the functions that reach machinery. */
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
			(n) => own(Object.prototype, n)?.value as unknown,
		),
		Function.prototype.call,
		Function.prototype.apply,
		Function.prototype.bind,
	].filter((v) => typeof v === 'function' || (typeof v === 'object' && v !== null)),
);

/** The names of the engine's functions in {@link FORBIDDEN}, to know them in another realm. */
const FORBIDDEN_NAMES: ReadonlySet<string> = new Set([
	'Function',
	'AsyncFunction',
	'GeneratorFunction',
	'AsyncGeneratorFunction',
	'eval',
	'Object',
	'__defineGetter__',
	'__defineSetter__',
	'__lookupGetter__',
	'__lookupSetter__',
	'call',
	'apply',
	'bind',
]);

/** Whether `value` is one of {@link FORBIDDEN}, from this realm or another. */
function isForbidden(value: unknown): boolean {
	if (FORBIDDEN.has(value)) return true;
	if (typeof value === 'function') {
		const name = own(value, 'name')?.value as unknown;
		return typeof name === 'string' && FORBIDDEN_NAMES.has(name) && isNative(value);
	}
	return (
		typeof value === 'object' &&
		value !== null &&
		own(value, Symbol.toStringTag)?.value === 'Reflect'
	);
}

/** The descriptor of `key` in the class of `target`, and not on the object itself. */
function classMember(target: object, key: string): PropertyDescriptor | undefined {
	if (own(target, key)) return undefined;
	for (let o = protoOf(target); o && isScriptClassPrototype(o); o = protoOf(o)) {
		const d = own(o, key);
		if (d) return d;
	}
	return undefined;
}

/** Whether `key` is a method of the class of `target`, which no value can replace. */
export const isClassMethod = (target: object, key: string): boolean =>
	typeof classMember(target, key)?.value === 'function';

/** Whether `key` is a Property Get of a class that marks its properties for late-bound code. */
export const isGetter = (target: object, key: string): boolean =>
	dispatchName(target, `${DISPATCH_PREFIX}params:${key.toLowerCase()}`) !== undefined &&
	classMember(target, key)?.get !== undefined;

/**
 * Reads member `key` of `target` (through its getter): error 438 for a forbidden value, 450 for a
 * property that can only be set.
 */
export function read(target: object, key: string): unknown {
	const value: unknown = Reflect.get(target, key);
	if (value === undefined) {
		const d = classMember(target, key);
		if (d?.set && !d.get) throw new VbaRuntimeError(450);
	}
	return isForbidden(value) ? noMember(key) : value;
}

/** Whether `key` is a method, found without running a getter. */
export function hasMethod(target: object, key: string): boolean {
	for (let o: object | null = target; o; o = Object.getPrototypeOf(o) as object | null) {
		const d = Object.getOwnPropertyDescriptor(o, key);
		if (d) return typeof d.value === 'function';
	}
	return false;
}
