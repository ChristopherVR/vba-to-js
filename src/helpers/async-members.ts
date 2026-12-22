// Late-bound access to members that may answer with a Promise: the awaited forms of `statements.ts`
// and of the Let coercion that reads a default member. A member of a host is awaited wherever it
// is read, called or assigned; a class of the project whose Property procedures wait has them as
// methods (`get_Total`), which its dispatch names lead to.
import { VT, VbaRuntimeError, noMember } from 'vba-interpreter/runtime';
import {
	DEFAULT_GET,
	DEFAULT_LET,
	DEFAULT_SET,
	DISPATCH_PREFIX,
	NEW_ENUM,
	STORED_FIELD,
	STORED_OBJECT,
} from '../bridge/names';
import { arrayStore, readElement } from './array-store';
import { copyArray } from './arrays';
import { readDefaultAsync, readValue, readValues } from './async-values';
import { formObjects, isForm } from './form-registry';
import { hostMembers, hostValue, setReference } from './implicit';
import { hostArgument, memberArguments, Unread } from './late-args';
import { dispatchName, find, findOwn, read } from './lookup';
import { Collection } from './objects';
import { runtimeObject } from './runtime-object';
import { each } from './loops';
import { indexTuple, invokeMember, isScalar, refIndex, vbCall, vbIndex } from './statements';
import { storedAs, vbLetDefault, vbSetMember, vbStoreIndex } from './stores';
import { ref, type Ref } from './types';
import { fromVariant, toValue, typedResult, type Variant } from './values';

const isTarget = (x: unknown): x is object => typeof x === 'object' && x !== null;

/** The metadata a translated class keeps for a member: how `get`, `let` or `set` reaches it. */
const dispatched = (target: object, access: string, name: string): string | undefined =>
	dispatchName(target, `${DISPATCH_PREFIX}${access}:${name.toLowerCase()}`);

/** `v(i)` of an array or an object's default member. */
export async function vbIndexAsync(target: Variant, ...indices: Variant[]): Promise<Variant> {
	const array = arrayStore(target);
	if (array) return fromVariant(readElement(array, indexTuple(await readValues(...indices))));
	const native = Array.isArray(target) || !isTarget(target) || isScalar(target);
	if (native || runtimeObject(target) || target instanceof Collection)
		return await vbIndex(target, ...indices);
	const key = dispatchName(target, DEFAULT_GET);
	const name = find(target, key ? [key] : ['Item', 'Value', '_Default']) ?? noMember('');
	const member: unknown = await read(target, name);
	if (typeof member === 'function') return await invokeMember(target, name, member, indices);
	return indices.length === 0 ? member : vbIndexAsync(member, ...indices);
}

/** A ByRef place of a late-bound index: an element of an array, else the value read. */
export async function refIndexAsync(target: Variant, ...indices: Variant[]): Promise<Ref<Variant>> {
	return arrayStore(target)
		? refIndex(target, ...(await readValues(...indices)))
		: ref(await vbIndexAsync(target, ...indices));
}

/** `obj.Name(args)` on an object known only at run time. */
export async function vbCallAsync(
	target: Variant,
	name: string,
	...args: Variant[]
): Promise<Variant> {
	if (isTarget(target) && !runtimeObject(target) && !(target instanceof Collection)) {
		const getter = dispatched(target, 'get', name);
		const found = find(target, [getter ?? name]);
		// A property is read once: its value may answer later, and then take the arguments.
		const field = found !== undefined && !hasMethod(target, found);
		if (field) {
			const member: unknown = await read(target, found);
			if (typeof member === 'function')
				return typedResult(target, found, await invokeMember(target, found, member, args));
			if (args.length === 0) return typedResult(target, found, member);
			if (!Array.isArray(member) && isScalar(member)) throw new VbaRuntimeError(450);
			return vbIndexAsync(member, ...args.map(hostArgument));
		}
		if (found !== undefined && args.length && getter === found && takesNothing(target, found))
			return vbIndexAsync(await vbCall(target, name), ...args.map(hostArgument));
		if (found !== undefined && dispatched(target, 'types', found)) {
			const method = read(target, found) as (...given: Variant[]) => Variant;
			const given = await awaitedArguments(target, found, args);
			return typedResult(target, found, await Reflect.apply(method, target, given));
		}
	}
	const result = await vbCall(target, name, ...args);
	return isTarget(target)
		? typedResult(target, dispatched(target, 'get', name) ?? name, result)
		: result;
}

/** Whether `key` is a method, found without running a getter. */
function hasMethod(target: object, key: string): boolean {
	for (let o: object | null = target; o; o = Object.getPrototypeOf(o) as object | null) {
		const d = Object.getOwnPropertyDescriptor(o, key);
		if (d) return typeof d.value === 'function';
	}
	return false;
}

/** A late-bound call written as a statement. */
export async function vbInvokeAsync(
	target: Variant,
	name: string,
	...args: Variant[]
): Promise<void> {
	const bridge = runtimeObject(target);
	if (bridge) await bridge.invoke('call', name, args.map(hostArgument));
	else await vbCallAsync(target, name, ...args);
}

/** `obj.Name` read by name. */
export const vbMemberAsync = (target: Variant, name: string): Promise<Variant> =>
	vbCallAsync(target, name);

/** Calls the Property Let or Set method `name` of a class of the project. */
async function callSetter(target: object, name: string, args: Variant[]): Promise<void> {
	const key = find(target, [name], 'set') ?? noMember(name);
	const method = read(target, key);
	if (typeof method !== 'function') throw new VbaRuntimeError(450);
	await Reflect.apply(method, target, await awaitedArguments(target, key, args, true));
}

/** The arguments of a member, each object that a typed parameter takes the value of read in order. */
async function awaitedArguments(
	target: object,
	key: string,
	args: Variant[],
	setter = false,
): Promise<Variant[]> {
	const out = memberArguments(target, key, args, setter, true);
	for (const [i, arg] of out.entries())
		if (arg instanceof Unread) out[i] = arg.convert(await readValue(arg.value));
	return out;
}

/** `obj.Name = value` by name, with VBA's error for a member that cannot be assigned. */
export async function vbSetMemberAsync(
	target: Variant,
	name: string,
	value: Variant,
	access: 'let' | 'set' = 'let',
): Promise<void> {
	const bridge = runtimeObject(target);
	const object = access === 'let' && toValue(value).vt === VT.Object;
	if (bridge)
		return await bridge.store(access, name, [], object ? await asVariantAsync(value) : value);
	const setter = isTarget(target) && dispatched(target, access, name);
	if (setter) return callSetter(target, setter, [value]);
	const other = access === 'set' ? 'let' : 'set';
	if (
		isTarget(target) &&
		(dispatched(target, 'get', name) ||
			(dispatched(target, other, name) && !(access === 'let' && storedAs(target, name))))
	)
		return vbStoreIndexAsync(target, name, access, value);
	if (isTarget(target) && behindForm(target, name)) return vbAssign(target, name, value, access);
	const as = isTarget(target) ? storedAs(target, name) : undefined;
	if (as === STORED_OBJECT && access === 'let')
		return vbLetDefaultAsync(await vbMemberAsync(target, name), value);
	if (object && (as === undefined || as === STORED_FIELD)) value = await asVariantAsync(value);
	else if (object && /\d$/.test(as ?? '')) value = await readValue(value);
	vbSetMember(target, name, value, access === 'set' ? 'set' : 'value');
}

/** The object behind a form when it has `name`, which the form's module does not declare. */
const behindForm = (target: object, name: string): object | undefined =>
	isForm(target) && findOwn(target, [name], 'set') === undefined
		? (formObjects.get(target) ?? undefined)
		: undefined;

/** The control a member of a form gives, for a store of a value that is no object itself. */
async function controlOf(
	target: object,
	name: string,
	value: Variant,
): Promise<object | undefined> {
	const object = behindForm(target, name);
	if (!object || toValue(value).vt === VT.Object) return undefined;
	const key = find(object, [name], 'get');
	const current: Variant = key === undefined ? undefined : await read(object, key);
	return current && toValue(current).vt === VT.Object ? current : undefined;
}

/**
 * `obj.Name = value` on a host object. An assignment cannot be awaited in JavaScript, so a member
 * whose write takes time is a method `let_Name` (or `set_Name`, for `Set`) that returns a Promise;
 * any other member is assigned.
 */
export async function vbAssign(
	target: Variant,
	name: string,
	value: Variant,
	access: 'let' | 'set' = 'let',
): Promise<void> {
	const bridge = runtimeObject(target);
	if (bridge) return await bridge.store(access, name, [], value);
	if (isTarget(target)) {
		const member = hostMembers.get(target);
		if (member) return vbAssign(...member, hostValue(member[0], value), access);
		const setter =
			dispatched(target, access, name) ?? find(target, [`${access}_${name}`, `let_${name}`]);
		if (setter) return callSetter(target, setter, [value]);
		const control = access === 'let' ? await controlOf(target, name, value) : undefined;
		if (control) return vbLetDefaultAsync(control, value);
	}
	target[name] = value;
}

/**
 * `obj(args) = value` and `obj.Name(args) = value`. With `object`, a Let whose value is still the
 * object that was assigned: a Property Let of the project receives that.
 */
export async function vbStoreIndexAsync(
	target: Variant,
	name: string,
	access: 'let' | 'set' | 'basic' | 'object',
	...args: Variant[]
): Promise<void> {
	const unread = access === 'object';
	if (access === 'object') access = 'let';
	const bridge = runtimeObject(target);
	const array = arrayStore(name || !isTarget(target) ? undefined : target);
	// A library object and a Variant array take the value of an object that Let gives them.
	if (unread && (bridge || array)) args = [...args.slice(0, -1), await asVariantAsync(args.at(-1))];
	if (access === 'let' && array?.elemVt === VT.Object)
		return vbLetDefaultAsync(await vbIndexAsync(target, ...args.slice(0, -1)), args.at(-1));
	if (bridge || array || !isTarget(target) || target instanceof Collection) {
		if (array) args = [...(await readValues(...args.slice(0, -1))), args.at(-1)];
		// A Collection's item is assigned through its default member.
		if (target instanceof Collection && access !== 'set' && args.length === 2)
			return vbLetDefaultAsync(target.Item(await readValue(args[0])), args[1]);
		const how = access === 'let' ? 'value' : access;
		return await (vbStoreIndex(target, name, how, ...args) as void | Promise<void>);
	}
	if (access === 'basic') access = 'let';
	const setter = name
		? dispatched(target, access, name)
		: dispatchName(target, access === 'let' ? DEFAULT_LET : DEFAULT_SET);
	if (setter) return callSetter(target, setter, args);
	const read = name ? dispatched(target, 'get', name) : dispatchName(target, DEFAULT_GET);
	// A Property Get without parameters returns what the indices are for.
	const getter = name && read && args.length > 1 && takesNothing(target, read) ? undefined : read;
	if (name && access === 'set' && (getter || dispatched(target, 'let', name)))
		throw new VbaRuntimeError(450);
	const value: Variant = args.at(-1);
	const indices = args.slice(0, -1);
	if (getter) {
		if (access === 'let') {
			const result: Variant = name
				? await vbCallAsync(target, name, ...indices)
				: await vbIndexAsync(target, ...indices);
			if (toValue(result).vt === VT.Object) return vbLetDefaultAsync(result, value);
		}
		throw new VbaRuntimeError(451);
	}
	if (!name) return vbStoreIndex(target, name, access, ...args);
	const held: Variant = await vbMemberAsync(target, name);
	return vbStoreIndexAsync(
		held,
		'',
		unread ? 'object' : access,
		...indices.map(hostArgument),
		value,
	);
}

/** Whether a Property Get, which an asynchronous class has as a method, has no parameters. */
function takesNothing(target: object, getter: string): boolean {
	const method: unknown = Reflect.get(target, getter);
	return typeof method === 'function' && method.length === 0;
}

/** `obj = value`: through the default member, or that of the object a read-only one gives. */
export async function vbLetDefaultAsync(
	target: Variant,
	value: Variant,
	member?: string,
	result?: 'result',
): Promise<void> {
	if (result && toValue(target).vt !== VT.Object) return;
	if (target === null) throw new VbaRuntimeError(91);
	const bridge = runtimeObject(target);
	if (bridge) return await bridge.store('let', member ?? '', [], value);
	if (member !== undefined) {
		const setter = isTarget(target) && dispatched(target, 'let', member);
		return setter ? callSetter(target, setter, [value]) : vbLetDefault(target, value, member);
	}
	if (!isTarget(target) || toValue(target).vt !== VT.Object) throw new VbaRuntimeError(424);
	const setter = dispatchName(target, DEFAULT_LET);
	if (setter) {
		const key = find(target, [setter], 'set') ?? noMember('');
		if (hasMethod(target, key)) return callSetter(target, setter, [value]);
		if (Reflect.set(target, key, value)) return;
	} else if (!dispatchName(target, DEFAULT_GET)) {
		const slow = find(target, ['let_Value', 'let__Default']);
		if (slow) return callSetter(target, slow, [value]);
		const key = find(target, ['Value', '_Default'], 'set') ?? noMember('');
		if (Reflect.set(target, key, value)) return;
	}
	const inner: Variant = await readDefaultAsync(target);
	if (!isTarget(inner) || toValue(inner).vt !== VT.Object) throw new VbaRuntimeError(451);
	return vbLetDefaultAsync(inner, value);
}

/** A value stored by Let: an object is read through its default member once. */
export async function asVariantAsync(value: Variant, member?: string): Promise<Variant> {
	value = await value;
	if (toValue(value).vt !== VT.Object) return value;
	if (value === null) throw new VbaRuntimeError(91);
	if (member === undefined) return readDefaultAsync(value as object);
	return member === '' ? noMember('') : vbCallAsync(value, member);
}

/** A bare assignment in plain Basic (see `basicValue`). */
export async function basicValueAsync(
	value: Variant,
	mode: 'object' | 'variant' | 'let',
	member?: string,
): Promise<Variant> {
	value = await value;
	if (mode === 'object') return setReference(value);
	return copyArray(mode === 'let' ? await asVariantAsync(value, member) : value);
}

/** What `For Each` goes over: an array or anything enumerable, an `AsyncIterable` included. */
export async function eachSource(
	target: Variant,
	resumeItem?: readonly [Variant],
): Promise<Iterable<Variant> | AsyncIterable<Variant>> {
	let source: Variant = target;
	if (isTarget(target) && !runtimeObject(target) && !arrayStore(target)) {
		const name = dispatchName(target, NEW_ENUM);
		if (name) source = await vbMemberAsync(target, name);
		if (isTarget(source) && Symbol.asyncIterator in source) return source as AsyncIterable<Variant>;
		if (name && !(isTarget(source) && Symbol.iterator in source)) return noMember('_NewEnum');
	}
	return each(source, resumeItem);
}

/** `For Each x In obj`: `for await (x of eachAsync(obj))`. */
export async function* eachAsync(
	target: Variant,
	resumeItem?: readonly [Variant],
): AsyncGenerator<Variant, void, undefined> {
	yield* await eachSource(await target, resumeItem);
}
