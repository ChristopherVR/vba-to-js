// What a call lends its ByRef parameters: elements of arrays, which it keeps from being resized
// until it returns, and variables of another type than the parameter, which take its value then.
import { letAs, release, retain, vArr, VT, type VbaArray } from 'vba-interpreter/runtime';
import type { VbaTypeName } from '../bridge/types';
import { arrayStore } from './array-store';
import { drop, objectRef, peek } from './counted';
import { asObject, type AnyClass } from './object-checks';
import { activity, replacedByCall } from './references';
import { session } from './session';
import { DECLARED, elementRef, LOCATION, type Located, type Ref } from './types';
import { fromStored, toValue, type Variant } from './values';

/** The number of a type, by its VBA name. */
export const typeNumber = (type: Exclude<VbaTypeName, 'Variant'>): number =>
	type === 'LongPtr' ? VT.LongLong : VT[type];

/** The caller's variable that an element of a ParamArray stands for. */
export const VARIABLE_AT = Symbol('variable');

export function variableOf(array: object, indices: readonly number[]): Ref<unknown> | null {
	if (!(VARIABLE_AT in array)) return null;
	return (array[VARIABLE_AT] as (at: readonly number[]) => Ref<unknown> | null)(indices);
}

/** The type of the storage behind a reference: a Variant's when nothing else is known. */
function declaredType(place: Located<unknown>): number {
	const at = place[LOCATION];
	const array = at && 'owner' in at && Array.isArray(at.key) ? arrayStore(at.owner) : undefined;
	// An element of a ParamArray is the caller's variable.
	const own = array && at && variableOf(array, (at as { readonly key: unknown }).key as number[]);
	if (own) return declaredType(own);
	return place[DECLARED] ?? array?.elemVt ?? VT.Variant;
}

/** Whether a parameter of type `vt` is the variable itself. */
export const sameType = (place: Ref<Variant>, vt: number): boolean => declaredType(place) === vt;

/**
 * Parameters that stand for a variable of another type. A late-bound call can be given one, and so
 * can an element of an array in a Variant: the parameter is still a variable of its own type, and
 * the caller's takes its value once the call returns, not when it fails.
 */
export class Converted {
	private copies: { readonly to: Ref<Variant>; readonly from: Ref<Variant> }[] = [];
	private values: Ref<Variant>[] = [];
	private cells: Ref<Variant>[] = [];

	/** The parameter, which starts with `value`. */
	parameter(to: Ref<Variant>, value: Variant): Ref<Variant> {
		const from = objectRef(value);
		this.copies.push({ to, from });
		return from;
	}

	/** The parameter for an expression that is no variable: it lives, as `value` does, for the call. */
	temporary(value: Variant): Ref<Variant> {
		const cell = objectRef(value);
		this.values.push(objectRef(value));
		this.cells.push(cell);
		return cell;
	}

	/** The call returned: every variable takes its value, and the first error is the caller's. */
	store(): void {
		let failure: { readonly error: unknown } | undefined;
		for (const { to, from } of this.copies)
			try {
				const old: Variant = to.value;
				if (old !== from.value) replacedByCall(old);
				to.value = from.value;
			} catch (error) {
				failure ??= { error };
			}
		this.release();
		if (failure) throw failure.error;
	}

	release(): void {
		const { copies, values, cells } = this;
		this.copies = [];
		this.values = [];
		this.cells = [];
		for (const { from } of copies) drop(peek(from));
		// What the call left in its parameters goes first, in their order, as `giveBack` does.
		for (const cell of [...cells, ...values]) drop(peek(cell));
	}

	/** Runs the call, which has returned once a Promise it gives has an answer. */
	during<T>(invoke: () => T): T {
		let result: T;
		try {
			result = invoke();
		} catch (error) {
			this.release();
			throw error;
		}
		if (result instanceof Promise) return this.duringAsync(() => result) as T;
		this.store();
		return result;
	}

	/** Runs a call that waits. */
	async duringAsync<T>(invoke: () => T | Promise<T>): Promise<T> {
		let result: T;
		try {
			result = await invoke();
		} catch (error) {
			this.release();
			throw error;
		}
		this.store();
		return result;
	}
}

// A call owns its element references, even if a later argument or the call throws. The array
// cannot be resized meanwhile and, where references are counted, keeps the objects in it.
interface Lent {
	readonly arrays: VbaArray[];
	readonly converted: Converted;
}
let lent: Lent | undefined;

function borrow(store: VbaArray): void {
	store.locked++;
	if (activity.depth) retain(vArr(store));
}

function giveBack(store: VbaArray): void {
	store.locked--;
	if (activity.depth) release(vArr(store));
}

export function withArrayRefs<T>(invoke: () => T): T {
	const outer = lent;
	const own: Lent = { arrays: [], converted: new Converted() };
	lent = own;
	try {
		return own.converted.during(invoke);
	} finally {
		lent = outer;
		own.arrays.forEach(giveBack);
	}
}

/** `withArrayRefs` for a call that waits: the elements stay borrowed until it has answered. */
export async function withArrayRefsAsync<T>(invoke: () => T | Promise<T>): Promise<T> {
	const outer = lent;
	const own: Lent = { arrays: [], converted: new Converted() };
	lent = own;
	try {
		return await own.converted.duringAsync(invoke);
	} finally {
		lent = outer;
		own.arrays.forEach(giveBack);
	}
}

/**
 * An argument converted to the type of its parameter, `Show V(0), D`: the arrays of the elements
 * before it are free meanwhile, as the default member of `D` may store into them.
 */
export function unlent<T>(convert: () => T): T {
	const free = loosen();
	try {
		return convert();
	} finally {
		tighten(free);
	}
}

/** `unlent` for a default member that waits. */
export async function unlentAsync<T>(convert: () => T | Promise<T>): Promise<T> {
	const free = loosen();
	try {
		return await convert();
	} finally {
		tighten(free);
	}
}

function loosen(): readonly VbaArray[] {
	const free = [...(lent?.arrays ?? [])];
	for (const store of free) store.locked--;
	return free;
}

function tighten(free: readonly VbaArray[]): void {
	for (const store of free) store.locked++;
}

/** A parameter that starts with the value of `place` and gives it back when the call returns. */
export const lend = (place: Ref<Variant>): Ref<Variant> | undefined =>
	lent?.converted.parameter(place, place.value);

/** A reference to an element of an array: `Foo a(i)` with a ByRef parameter. */
export function refItem<T>(array: T[], ...indices: number[]): Ref<T> {
	const store = arrayStore(array);
	if (store && lent) {
		store.offset(indices);
		borrow(store);
		lent.arrays.push(store);
	}
	return elementRef(array, indices);
}

/**
 * `convertedRef(refIndex(v, 0), 'Long')`: an element of the array a Variant holds, for a ByRef
 * parameter of a type of its own. Inside `withArrayRefs`, whose call it is for.
 */
export function convertedRef(
	place: Ref<any>,
	type: Exclude<VbaTypeName, 'Variant'>,
	...classes: readonly AnyClass[]
): Ref<any> {
	const vt = typeNumber(type);
	if (vt === VT.Object) asObject(place.value, ...classes);
	if (!lent || sameType(place, vt)) return place;
	const value: Variant = place.value;
	return lent.converted.parameter(
		place,
		vt === VT.Object ? value : fromStored(letAs(vt, toValue(value), session())),
	);
}
