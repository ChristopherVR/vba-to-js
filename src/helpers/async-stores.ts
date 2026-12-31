// The awaited forms of `stores.ts`: a member of a host is assigned through `let_Name` when its write
// takes time, and a Property Let or Set of the project that waits is a method.
import { checkItemStore, itemTarget, unmarked, type Marked } from './item-store';
import { VT, VbaRuntimeError, noMember } from 'vba-interpreter/runtime';
import {
	DEFAULT_GET,
	DEFAULT_LET,
	DEFAULT_SET,
	STORED_FIELD,
	STORED_OBJECT,
} from '../bridge/names';
import { arrayStore } from './array-store';
import { variableOf } from './byref';
import {
	asVariantAsync,
	awaitedCall,
	dispatched,
	isTarget,
	takesNothing,
	vbCallAsync,
	vbIndexAsync,
	vbMemberAsync,
} from './async-members';
import { readDefaultAsync, readValue, readValues } from './async-values';
import { formObjects, isForm } from './form-registry';
import { hostMembers, hostValue } from './implicit';
import { hostArgument } from './late-args';
import {
	defaultNames,
	dispatchName,
	find,
	hasMethod,
	findOwn,
	memberClasses,
	read,
} from './lookup';
import { setReference } from './object-checks';
import { Collection } from './objects';
import { runtimeObject } from './runtime-object';
import { isScalar, needsObject } from './statements';
import {
	ownsMember,
	refuseIndices,
	storedAs,
	takesValue,
	vbLetDefault,
	vbSetMember,
	vbStoreArray,
	vbStoreIndex,
	type ReadResult,
} from './stores';
import { onlySets } from './typed-ref';
import { DECLARED, type Located, type Ref } from './types';
import { toValue, type Variant } from './values';

/** Calls the Property Let or Set method `name` of a class of the project. */
async function callSetter(target: object, name: string, args: Variant[]): Promise<void> {
	const key = find(target, [name], 'set') ?? noMember(name);
	const method = read(target, key);
	if (typeof method !== 'function') throw new VbaRuntimeError(450);
	if (method.length > args.length) throw new VbaRuntimeError(449);
	await awaitedCall(target, key, method, args, true);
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
	// Without an object the store fails before the value's default member is read.
	if (!isTarget(target)) needsObject(target, name);
	const setter = isTarget(target) && dispatched(target, access, name);
	if (setter) {
		if (access === 'set') setReference(value, ...memberClasses(target, name));
		return callSetter(target, setter, [value]);
	}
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

/**
 * `x = value` through a ByRef Variant: one that stands for an object variable gives a value that is
 * no object to the default member of its object.
 */
export async function putRef(place: Ref<Variant>, value: Variant): Promise<void> {
	const { [DECLARED]: declared } = place as Located<Variant>;
	if (declared !== VT.Object || toValue(value).vt === VT.Object) place.value = value;
	else if (onlySets(place.value)) throw new VbaRuntimeError(450);
	else await vbLetDefaultAsync(place.value, value);
}

/** `args(0) = value` of a ParamArray, whose elements stand for the caller's variables. */
export async function vbStoreArrayAsync(
	value: Variant,
	target: Variant[],
	...indices: number[]
): Promise<void> {
	const array = arrayStore(target);
	const place = array && variableOf(array, indices);
	if (place) await putRef(place as Ref<Variant>, value);
	else vbStoreArray(value, target, ...indices);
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
	marked: Marked<'let' | 'set' | 'basic' | 'object'>,
	...args: Variant[]
): Promise<void> {
	let { access, reached } = unmarked<'let' | 'set' | 'basic' | 'object'>(marked);
	const unread = access === 'object';
	if (access === 'object') access = 'let';
	const bridge = runtimeObject(target);
	const array = arrayStore(name || !isTarget(target) ? undefined : target);
	/** A library object and a Variant array take the value of an object that Let gives them. */
	const given = async (): Promise<Variant> =>
		unread && (bridge || array) ? await asVariantAsync(args.at(-1)) : args.at(-1);
	if (bridge) args = [...args.slice(0, -1), await given()];
	if (access === 'let' && array?.elemVt === VT.Object)
		return vbLetDefaultAsync(await vbIndexAsync(target, ...args.slice(0, -1)), args.at(-1));
	if (bridge || array || !isTarget(target) || target instanceof Collection) {
		if (array) args = [...(await readValues(...args.slice(0, -1))), await given()];
		if (target instanceof Collection && access !== 'set' && /^(?:item)?$/i.test(name)) {
			// An object the Collection gives takes the value; any other item is read-only.
			checkItemStore(access, reached, args.length - 1);
			const item: Variant = await vbIndexAsync(target, ...args.slice(0, -1));
			const isObject = toValue(item).vt === VT.Object;
			return vbLetDefaultAsync(itemTarget(item, isObject, reached), args.at(-1));
		}
		// A Collection's item is read-only, which `vbStoreIndex` reports once the value is read.
		if (target instanceof Collection && access !== 'set')
			args = [...args.slice(0, -1), await asVariantAsync(args.at(-1))];
		const how = access === 'let' ? 'value' : access === 'set' ? (`set${reached}` as const) : access;
		return await (vbStoreIndex(target, name, how, ...args) as void | Promise<void>);
	}
	if (access === 'basic') access = 'let';
	if (access === 'set' && toValue(args.at(-1)).vt !== VT.Object) throw new VbaRuntimeError(424);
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
		throw new VbaRuntimeError(access === 'set' ? 450 : 451);
	}
	if (!name) return vbStoreIndex(target, name, access, ...args);
	const held: Variant = await vbMemberAsync(target, name);
	if (held === null) throw new VbaRuntimeError(91);
	if (arrayStore(held)) return refuseIndices(target, read ?? name);
	if (ownsMember(target, name) && isScalar(held)) throw new VbaRuntimeError(451);
	if (isScalar(held)) throw new VbaRuntimeError(450);
	return vbStoreIndexAsync(
		held,
		'',
		unread ? 'object' : access,
		...indices.map(hostArgument),
		value,
	);
}

/** `obj = value`: through the default member, or that of the object a read-only one gives. */
export async function vbLetDefaultAsync(
	target: Variant,
	value: Variant,
	member?: string,
	result?: ReadResult,
): Promise<void> {
	if (!takesValue(target, result)) return;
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
		const own = defaultNames(target, DEFAULT_LET, ['Value', '_Default']);
		if (!own.length) return noMember('');
		const slow = find(target, ['let_Value', 'let__Default']);
		if (slow) return callSetter(target, slow, [value]);
		const key = find(target, own, 'set') ?? noMember('');
		if (Reflect.set(target, key, value)) return;
	}
	const inner: Variant = await readDefaultAsync(target);
	if (!isTarget(inner) || toValue(inner).vt !== VT.Object) throw new VbaRuntimeError(451);
	return vbLetDefaultAsync(inner, value);
}
