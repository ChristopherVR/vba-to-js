// Late-bound access to members that may answer with a Promise: the awaited forms of `statements.ts`
// and of the Let coercion that reads a default member. A member of a host is awaited wherever it
// is read, called or assigned; a class of the project whose Property procedures wait has them as
// methods (`get_Total`), which its dispatch names lead to.
import { VT, VbaRuntimeError, noMember } from 'vba-interpreter/runtime';
import { DEFAULT_GET, DISPATCH_PREFIX, NEW_ENUM } from '../bridge/names';
import { arrayStore, readElement } from './array-store';
import { copyArray } from './arrays';
import { readDefaultAsync, readValue, readValues } from './async-values';
import { setReference } from './object-checks';
import { Converted } from './byref';
import { hostArgument, memberArguments, refusing, Unread } from './late-args';
import { defaultNames, dispatchName, find, read } from './lookup';
import { Collection } from './objects';
import { runtimeObject } from './runtime-object';
import { forBounds } from './for-bounds';
import { likeBroken } from './broken-loop';
import { each, takesElements, type EachMode } from './loops';
import {
	indexable,
	indexTuple,
	invokeMember,
	isScalar,
	vbCall,
	vbIndex,
	indexedResult,
	takesNoArguments,
} from './statements';
import { refIndex } from './typed-ref';
import { ref, type Ref } from './types';
import { fromVariant, toValue, typedResult, type Variant } from './values';

export const isTarget = (x: unknown): x is object => typeof x === 'object' && x !== null;

/** The metadata a translated class keeps for a member: how `get`, `let` or `set` reaches it. */
export const dispatched = (target: object, access: string, name: string): string | undefined =>
	dispatchName(target, `${DISPATCH_PREFIX}${access}:${name.toLowerCase()}`);

/** `v(i)` of an array or an object's default member. */
export async function vbIndexAsync(target: Variant, ...indices: Variant[]): Promise<Variant> {
	const array = arrayStore(target);
	if (array) return fromVariant(readElement(array, indexTuple(await readValues(...indices))));
	const native = Array.isArray(target) || !isTarget(target) || isScalar(target);
	if (native || runtimeObject(target) || target instanceof Collection)
		return await vbIndex(target, ...indices);
	const key = dispatchName(target, DEFAULT_GET);
	const names = defaultNames(target, DEFAULT_GET, ['Item', 'Value', '_Default']);
	const name = find(target, names) ?? noMember('');
	const member: unknown = await read(target, name);
	if (typeof member === 'function') {
		if (!key || !indices.length || !takesNothing(target, name))
			return await invokeMember(target, name, member, indices);
		return vbIndexAsync(indexable(await invokeMember(target, name, member, [])), ...indices);
	}
	return indices.length === 0 ? member : vbIndexAsync(indexable(member), ...indices);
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
		if (found === undefined && ['let', 'set'].some((kind) => dispatched(target, kind, name)))
			throw new VbaRuntimeError(450);
		// A property is read once: its value may answer later, and then take the arguments.
		const field = found !== undefined && !hasMethod(target, found);
		if (field) {
			const member: unknown = await read(target, found);
			if (typeof member === 'function')
				return typedResult(target, found, await invokeMember(target, found, member, args));
			if (args.length === 0) return typedResult(target, found, member);
			const own = takesNoArguments(target, found, args, true);
			return vbIndexAsync(
				own ? indexedResult(member) : indexable(member),
				...args.map(hostArgument),
			);
		}
		if (found !== undefined && args.length && getter === found && takesNothing(target, found))
			return vbIndexAsync(indexedResult(await vbCall(target, name)), ...args.map(hostArgument));
		// A function without parameters: the arguments are for the object it returns.
		if (
			found !== undefined &&
			!getter &&
			args.length &&
			takesNoArguments(target, found, args, true)
		)
			return vbIndexAsync(indexedResult(await vbCall(target, name)), ...args.map(hostArgument));
		if (found !== undefined && dispatched(target, 'types', found)) {
			const method = read(target, found) as (...given: Variant[]) => Variant;
			const result = await awaitedCall(target, found, method, args);
			return typedResult(target, found, result);
		}
	}
	const result = await vbCall(target, name, ...args);
	return isTarget(target)
		? typedResult(target, dispatched(target, 'get', name) ?? name, result)
		: result;
}

/** Whether `key` is a method, found without running a getter. */
export function hasMethod(target: object, key: string): boolean {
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
	else {
		// A variable is no statement (438), and what takes no arguments is given none (450).
		if (isTarget(target) && !(target instanceof Collection))
			takesNoArguments(target, name, args, false);
		await vbCallAsync(target, name, ...args);
	}
}

/** `obj.Name` read by name. */
export const vbMemberAsync = (target: Variant, name: string): Promise<Variant> =>
	vbCallAsync(target, name);

/** Whether a Property Get, which an asynchronous class has as a method, has no parameters. */
export function takesNothing(target: object, getter: string): boolean {
	const method: unknown = Reflect.get(target, getter);
	// JavaScript counts no optional parameters.
	return (
		typeof method === 'function' && method.length === 0 && !dispatched(target, 'params', getter)
	);
}

/** What an object given to a typed parameter stands for: error 13 when it has no value. */
async function readLate(value: Variant): Promise<Variant> {
	try {
		return await readValue(value);
	} catch (e) {
		return refusing(() => {
			throw e;
		});
	}
}

/** Calls a member, each object that a typed parameter takes the value of read in order. */
export async function awaitedCall(
	target: object,
	key: string,
	method: Function,
	args: Variant[],
	setter = false,
): Promise<Variant> {
	const converted = new Converted();
	return converted.duringAsync(async () => {
		const given = memberArguments(target, key, args, converted, setter, true);
		for (const [i, arg] of given.entries())
			if (arg instanceof Unread) given[i] = arg.convert(await readLate(arg.value));
		return (await Reflect.apply(method, target, given)) as Variant;
	});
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
	mode?: EachMode,
	into?: Ref<Variant>,
): Promise<Iterable<Variant> | AsyncIterable<Variant>> {
	let source: Variant = target;
	if (!takesElements(into)) return each(target, resumeItem, mode, into);
	if (isTarget(target) && !runtimeObject(target) && !arrayStore(target)) {
		const name = dispatchName(target, NEW_ENUM);
		if (name) source = await vbMemberAsync(target, name);
		if (isTarget(source) && Symbol.asyncIterator in source) return source as AsyncIterable<Variant>;
		if (name && !(isTarget(source) && Symbol.iterator in source)) return noMember('_NewEnum');
	}
	return each(source, resumeItem, mode);
}

/** `For Each x In obj`: `for await (x of eachAsync(obj))`. */
export function eachAsync(
	target: Variant,
	resumeItem?: readonly [Variant],
	mode?: EachMode,
	into?: Ref<Variant>,
): AsyncGenerator<Variant, void, undefined> {
	const loop = walk();
	return loop;

	async function* walk(): AsyncGenerator<Variant, void, undefined> {
		const source = await eachSource(await target, resumeItem, mode, into);
		likeBroken(loop, source);
		yield* source;
	}
}

/** `forBounds` of a loop whose start can be an object: it is read once the other bounds are known. */
export async function forBoundsAsync(
	first: Variant,
	...rest: [last: Variant, step?: Variant]
): Promise<ReturnType<typeof forBounds>> {
	return forBounds(await asVariantAsync(first), ...rest);
}
