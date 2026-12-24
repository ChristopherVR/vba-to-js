// VBA arrays in translated code: `newArray` creates one (any lower bounds, any rank), `a[i]` and
// `a[i][j]` read and write elements, and `ReDim`, `ReDimPreserve`, `Erase`, `LBound` and `UBound`
// work on it in place. The array is the runtime's `VbaArray` behind a Proxy (`array-store.ts`), so
// bounds checks (error 9), resize rules (error 10) and element coercion are the runtime's.
import {
	VT,
	VbaArray,
	VbaRuntimeError,
	arrayOf,
	assignArray,
	type Bound,
	type Value,
} from 'vba-interpreter/runtime';
import type { VbaTypeName } from '../bridge/types';
import { copyFields, heldFields } from './record-fields';
import { validFixedStringWidth } from '../bridge/fixed-string';
import { arrayStore, classesOf, setClasses, wrapArray } from './array-store';
import { session } from './session';
import { DECLARED, LOCATION, type Located, type Ref } from './types';
import { codec, toValue, type Variant } from './values';

/** One dimension: the upper bound (lower bound 0) or `[lower, upper]`. */
export type ArrayBound = number | readonly [lower: number, upper: number];

/** An element type: a VBA type name, or a factory for user-defined type elements. */
export type ElementType = VbaTypeName | (() => object);

const VTS: Readonly<Record<VbaTypeName, number>> = {
	Boolean: VT.Boolean,
	Byte: VT.Byte,
	Integer: VT.Integer,
	Long: VT.Long,
	LongLong: VT.LongLong,
	LongPtr: VT.LongLong,
	Single: VT.Single,
	Double: VT.Double,
	Currency: VT.Currency,
	Decimal: VT.Decimal,
	Date: VT.Date,
	String: VT.String,
	Variant: VT.Variant,
	Object: VT.Object,
};

const toBounds = (bounds: readonly ArrayBound[]): Bound[] =>
	bounds.map((b) => (typeof b === 'number' ? { lo: 0, hi: b } : { lo: b[0], hi: b[1] }));

/** The runtime array behind `array`; error 13 when it is not an array. */
function storeOf(array: unknown): VbaArray {
	const store = arrayStore(array);
	if (!store) throw new VbaRuntimeError(13);
	return store;
}

/**
 * `Dim a(bounds) As type`: a new array. Without bounds it is a dynamic array that `ReDim`
 * allocates. `fixed` arrays (declared with bounds) cannot be resized, as in VBA.
 */
export function newArray(type: ElementType, ...bounds: ArrayBound[]): Variant[] {
	const options = { env: session(), fixed: bounds.length > 0 };
	const dims = toBounds(bounds);
	const store =
		typeof type === 'function'
			? new VbaArray(VT.Object, dims, { ...options, init: () => toValue(type()) })
			: new VbaArray(VTS[type], dims, options);
	return wrapArray(store, codec);
}

/** The runtime preserves fixed widths across element writes, copies, Erase and ReDim. */
export function newFixedStringArray(width: number, ...bounds: ArrayBound[]): Variant[] {
	if (!validFixedStringWidth(width)) throw new VbaRuntimeError(5);
	const store = new VbaArray(VT.String, toBounds(bounds), {
		env: session(),
		fixed: bounds.length > 0,
		fixedStringLength: width,
	});
	return wrapArray(store, codec);
}

/** A Byte() assignment copies an array or takes every byte of a VBA String,
 * including an unmatched final byte. ByRef may designate fixed storage. */
export function asByteArray(value: Variant, current?: true | Variant[]): number[] {
	if (current === true || arrayStore(current)?.fixed)
		throw new VbaRuntimeError(13, "Can't assign to array");
	return wrapArray(assignArray(VT.Byte, toValue(value), session()), codec) as number[];
}

/** `Dim a(bounds) As New C`: each slot owns its instance and starts as Nothing. */
export function newObjectArray(create: () => object, ...bounds: ArrayBound[]): Variant[] {
	const store = new VbaArray(VT.Object, toBounds(bounds), {
		env: session(),
		fixed: bounds.length > 0,
	});
	return wrapArray(store, codec, () => toValue(create()));
}

/** `ReDim a(bounds)`: reallocates the array in place; every element starts over. */
export function ReDim(array: Variant[], ...bounds: ArrayBound[]): void {
	storeOf(array).redim(toBounds(bounds));
}

/** `ReDim Preserve a(bounds)`: resizes the last dimension, keeping the elements. */
export function ReDimPreserve(array: Variant[], ...bounds: ArrayBound[]): void {
	storeOf(array).redim(toBounds(bounds), true);
}

/** `value` for a variable that holds `held`: error 10 while a `For Each` walks the array it holds. */
export function unlocked<T>(held: unknown, value: T): T {
	if (held !== value && arrayStore(held)?.locked) throw new VbaRuntimeError(10);
	return value;
}

/** The variable of `For Each v In v`: it takes no element while the loop walks the array it holds. */
export const lockedRef = (place: Ref<Variant>): Ref<Variant> => ({
	get value() {
		return place.value;
	},
	set value(value: Variant) {
		place.value = unlocked(place.value, value);
	},
});

/** `Erase a`: a dynamic array is deallocated, a fixed one reset to its initial values. */
export function Erase(array: Variant[]): void {
	const store = storeOf(array);
	const records = store.fixed ? store.data.map((v) => recordOf(v)) : [];
	store.erase();
	// A With block or a reference over a record of a fixed array sees it cleared.
	records.forEach((held, i) => {
		const empty = recordOf(store.data[i]);
		if (!held || !empty) return;
		storeRecord(held, empty);
		store.put(i, toValue(held));
	});
}

/** The record that an element of an array of records is. */
function recordOf(v: Value | undefined): Record<string, unknown> | undefined {
	const held = v?.vt === VT.Object && v.v ? codec.fromValue(v) : undefined;
	return isRecord(held) ? held : undefined;
}

/** `LBound(a, dimension)`. A plain JavaScript array has lower bound 0. */
export function LBound(array: Variant, dimension = 1): number {
	if (Array.isArray(array) && !arrayStore(array)) return 0;
	return storeOf(array).lbound(dimension);
}

/** `UBound(a, dimension)`. A plain JavaScript array has upper bound `length - 1`. */
export function UBound(array: Variant, dimension = 1): number {
	if (Array.isArray(array) && !arrayStore(array)) return (array as unknown[]).length - 1;
	return storeOf(array).ubound(dimension);
}

/** VBA's `Array(a, b, c)` under the default Option Base 0. */
export const ArrayOf = (...items: Variant[]): Variant[] =>
	wrapArray(arrayOf(items.map(toValue), 0, session()), codec);

/** Unqualified `Array` in a module that declares Option Base 1. */
export const ArrayOfBaseOne = (...items: Variant[]): Variant[] =>
	wrapArray(arrayOf(items.map(toValue), 1, session()), codec);

/** Explicit VBA.Array ignores Option Base; retain the spelling for reverse translation. */
export const VbaArrayOf = ArrayOf;

/** Whether a value is a plain object (a user-defined type value), not a class instance. */
export const isRecord = (x: unknown): x is Record<string, unknown> =>
	typeof x === 'object' && x !== null && Object.getPrototypeOf(x) === Object.prototype;

/**
 * The copy VBA makes when it assigns an array or a user-defined type (`a = b`): arrays and
 * user-defined type values are copied, deeply; objects and other values are returned as they are.
 */
export function copy<T>(value: T): T {
	return copied(value, true);
}

/** An array keeps its fixed size unless the copy is `resizable`: one for an array variable is. */
function copied<T>(value: T, resizable: boolean): T {
	const store = arrayStore(value);
	if (store) {
		const out = store.copy(resizable);
		store.data.forEach((v, i) => {
			const item = v.vt === VT.Object && v.v ? codec.fromValue(v) : null;
			if (isRecord(item)) out.put(i, toValue(copy(item)));
		});
		return wrapArray(out, codec) as T;
	}
	if (isRecord(value)) {
		return copyFields(value, copy) as T;
	}
	return value;
}

/**
 * Stores a record that was copied already into the storage of another one, field by field, as VBA
 * assigns records: a `With` block, a ByRef parameter and an address of the target stay valid.
 */
export function storeRecord(target: Record<string, unknown>, value: Record<string, unknown>): void {
	const old = Object.fromEntries(heldFields(target));
	for (const [name, next] of heldFields(value)) {
		const held = old[name];
		const from = arrayStore(next);
		const to = arrayStore(held);
		if (isRecord(held) && isRecord(next)) storeRecord(held, next);
		else if (from && to?.fixed && to.data.length === from.data.length) storeElements(to, from);
		else target[name] = next;
	}
}

function storeElements(to: VbaArray, from: VbaArray): void {
	from.data.forEach((next, i) => {
		const [held, value] = [to.data[i], next].map((v) =>
			v?.vt === VT.Object && v.v ? codec.fromValue(v) : null,
		);
		if (isRecord(held) && isRecord(value)) return storeRecord(held, value);
		to.put(i, next);
	});
}

/**
 * Value assignment into a Variant copies VBA arrays but retains object references. `classes` are
 * the ones the elements of an array of a class can be, which a Set of an element then checks.
 */
export function copyArray<T>(
	value: T,
	...classes: readonly (abstract new (...args: never[]) => object)[]
): T {
	const store = arrayStore(value);
	if (!store) return value;
	const out = copied(value, false);
	setClasses(storeOf(out), classes.length > 0 ? classes : classesOf(store));
	return out;
}

/**
 * `list = v`, where `v` is a Variant: a copy of the array it holds, whose elements must be of the
 * type of those of `list` (error 13).
 */
export function asArray(value: Variant, type: VbaTypeName): any[] {
	const store = arrayStore(value);
	if (store?.elemVt !== VTS[type]) throw new VbaRuntimeError(13);
	return copy(value as Variant[]);
}

/**
 * The array variable behind `place`, for a ByRef Variant parameter: it takes an array of its own
 * type, no object (error 13) and no other value (error 458).
 */
export function arrayRef(place: Ref<any>): Located<any> {
	const at = place as Located<any>;
	return {
		...(at[LOCATION] ? { [LOCATION]: at[LOCATION] } : {}),
		[DECLARED]: VT.Array,
		get value() {
			return place.value;
		},
		set value(value: Variant) {
			const held = arrayStore(place.value);
			const given = arrayStore(value);
			if (held && given?.elemVt !== held.elemVt)
				throw new VbaRuntimeError(toValue(value).vt === VT.Object ? 13 : 458);
			if (held?.fixed && given) {
				if (given.data.length !== held.data.length) throw new VbaRuntimeError(13);
				storeElements(held, given);
			} else place.value = value;
		},
	};
}

/** `ReDim v(bounds)` on a Variant: a new dynamic array of Variants (it can be resized again). */
export function redimmed(type: ElementType, ...bounds: ArrayBound[]): Variant[] {
	const array = newArray(type);
	ReDim(array, ...bounds);
	return array;
}

/**
 * `ReDim Preserve v(bounds)` on a Variant: the array it holds, resized (Excel lets the last lower
 * bound move; storage order is retained), or a new array of Variants, or of `type`, when it holds
 * none.
 */
export function ReDimPreserveVariant(held: Variant, ...bounds: ArrayBound[]): Variant[];
export function ReDimPreserveVariant(
	held: Variant,
	type: VbaTypeName,
	...bounds: ArrayBound[]
): Variant[];
export function ReDimPreserveVariant(
	held: Variant,
	...given: (ArrayBound | VbaTypeName)[]
): Variant[] {
	const type = typeof given[0] === 'string' ? given[0] : 'Variant';
	const bounds = given.filter((b): b is ArrayBound => typeof b !== 'string');
	const store = arrayStore(held);
	if (!store) return redimmed(type, ...bounds);
	store.redim(toBounds(bounds), true, true);
	return held as Variant[];
}

/** `ReDim v(bounds)` on a Variant that may hold a typed array, whose element type it keeps. */
export function redimmedLike(held: Variant, ...bounds: ArrayBound[]): Variant[] {
	const vt = arrayStore(held)?.elemVt;
	const type = (Object.keys(VTS) as VbaTypeName[]).find((name) => VTS[name] === vt);
	return redimmed(type ?? 'Variant', ...bounds);
}
