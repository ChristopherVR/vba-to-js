// The JavaScript face of a VBA array: a Proxy over the runtime's `VbaArray`, so translated code
// writes `a[i]` and `a[i][j]` while bounds, lower bounds, ReDim, Erase and the element type's
// coercion stay the runtime's. Elements cross the boundary through a codec (native value <->
// runtime Value) that `values.ts` supplies, which keeps this module free of a cycle.
import { NULL_STR, VT, VbaArray, VbaRuntimeError, type Value } from 'vba-interpreter/runtime';

/** Converts elements between the native and the runtime representation. */
export interface ElementCodec {
	toValue(value: unknown): Value;
	fromValue(value: Value): unknown;
	fromVariant(value: Value): unknown;
}

type AnyClass = abstract new (...args: never[]) => object;

const stores = new WeakMap<object, VbaArray>();
const proxies = new WeakMap<VbaArray, unknown[]>();
const autoNew = new WeakMap<VbaArray, () => Value>();

/** What the elements of an array of a class can be, when a Variant holds it. */
const elementClasses = new WeakMap<VbaArray, readonly AnyClass[]>();

export const classesOf = (store: VbaArray): readonly AnyClass[] => elementClasses.get(store) ?? [];

export function setClasses(store: VbaArray, classes: readonly AnyClass[]): void {
	if (classes.length > 0) elementClasses.set(store, classes);
}

/** An As New element is created on read only, including the first read after Set Nothing. */
export function readElement(store: VbaArray, indices: number[]): Value {
	const value = store.get(indices);
	if (value.vt !== VT.Object || value.v !== null) return value;
	const create = autoNew.get(store);
	if (!create) return value;
	const next = create();
	store.set(indices, next);
	return next;
}

/** The runtime array behind a translated array, or undefined for anything else. */
export const arrayStore = (value: unknown): VbaArray | undefined =>
	typeof value === 'object' && value !== null ? stores.get(value) : undefined;

/** Whether a value is an array made by the helpers. */
export const isVbArray = (value: unknown): boolean => arrayStore(value) !== undefined;

const indexOf = (key: string | symbol): number | undefined => {
	if (typeof key !== 'string' || key === '' || !/^-?\d+$/.test(key)) return undefined;
	return Number(key);
};

/**
 * A view of the array with the first `fixed.length` indexes given: the whole array, or for
 * `a[i][j]` the row `a[i]` of a two-dimensional array.
 */
function view(store: VbaArray, codec: ElementCodec, fixed: readonly number[]): unknown[] {
	const target: unknown[] = [];
	const decode = store.elemVt === VT.Variant ? codec.fromVariant : codec.fromValue;
	const complete = (): boolean => fixed.length + 1 >= store.rank;
	const proxy = new Proxy(target, {
		get(_t, key) {
			const i = indexOf(key);
			if (i !== undefined) {
				if (complete()) return decode(readElement(store, [...fixed, i]));
				return view(store, codec, [...fixed, i]);
			}
			if (key === 'length') return fixed.length === 0 ? store.count : 0;
			if (key === Symbol.iterator && fixed.length === 0) {
				return function* elements() {
					for (const v of store.values()) yield decode(v);
				};
			}
			return undefined;
		},
		set(_t, key, value) {
			const i = indexOf(key);
			if (i === undefined || !complete()) throw new VbaRuntimeError(9);
			const v = value === null && store.elemVt === VT.String ? NULL_STR : codec.toValue(value);
			store.set([...fixed, i], v);
			return true;
		},
		has(_t, key) {
			return indexOf(key) !== undefined || key === 'length';
		},
	});
	if (fixed.length === 0) stores.set(proxy, store);
	return proxy;
}

/** The translated array over a runtime array (the same array, not a copy). */
export function wrapArray(store: VbaArray, codec: ElementCodec, create?: () => Value): unknown[] {
	if (create) autoNew.set(store, create);
	let proxy = proxies.get(store);
	if (!proxy) {
		proxy = view(store, codec, []);
		proxies.set(store, proxy);
	}
	return proxy;
}
