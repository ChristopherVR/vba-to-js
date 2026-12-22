// The VBA number types as TypeScript aliases of `number`. They change nothing at run time; they
// keep the declared VBA type readable in translated code (`let total: Long = 0`) and let the
// reverse translator write `Dim total As Long` again. Generated code retains exact numeric
// payloads internally and unwraps them on return to JavaScript (see docs/translation.md).

import type { VbaArray } from 'vba-interpreter/runtime';
import { arrayStore } from './array-store';

/** VBA `Byte`: a whole number from 0 to 255. */
export type Byte = number;
/** VBA `Integer`: a 16-bit whole number. */
export type Integer = number;
/** VBA `Long`: a 32-bit whole number. */
export type Long = number;
/** VBA `LongLong`: a 64-bit whole number. */
export type LongLong = number;
/** VBA `LongPtr`: a pointer-sized whole number. */
export type LongPtr = number;
/** VBA `Single`: a 32-bit float. */
export type Single = number;
/** VBA `Double`: a 64-bit float. */
export type Double = number;
/** VBA `Currency`: a fixed-point number with four decimals. */
export type Currency = number;
/** VBA `Decimal`: a 96-bit decimal carried in a Variant. */
export type Decimal = number;
/** A `String` whose StrPtr the program asks for: null is the null string (`vbNullString`). */
export type NullableString = string | null;

/** A declaration whose type is written as a suffix, such as `count&`. */
export type VbaSuffix<T> = T;
/** A declaration whose type follows the module's DefInt, DefStr or other DefType statement. */
export type VbaDefType<T> = T;

/**
 * A ByRef parameter the procedure writes: the caller passes a `Ref` and sees the writes. A
 * ByRef parameter that is only read is translated as a plain value.
 */
export interface Ref<T> {
	value: T;
}

/**
 * Where the storage behind a reference is, for VarPtr: a named variable, a property or an element
 * of an object, or another reference. A plain cell is its own storage.
 */
export const LOCATION = Symbol('location');
export type Location =
	| { readonly name: string }
	| { readonly owner: object; readonly key: PropertyKey | readonly number[] }
	| { readonly ref: object };
/** What the reference makers return: a `Ref` that knows its storage. */
export interface Located<T> extends Ref<T> {
	readonly [LOCATION]?: Location | undefined;
}

/** A new reference cell holding `value` (a variable passed ByRef, or a temporary). */
export const ref = <T>(value: T): Ref<T> => ({ value });

/** An explicitly parenthesized ByRef argument: hold a temporary, not the caller's variable. */
export const refCopy = ref;

/**
 * A reference to a variable through a getter and a setter: `refTo(() => x, (v) => (x = v))`. A
 * project that uses VarPtr names a module variable, which is what has the address.
 */
export const refTo = <T>(get: () => T, set: (value: T) => void, name?: string): Located<T> => ({
	[LOCATION]: name === undefined ? undefined : { name },
	get value(): T {
		return get();
	},
	set value(v: T) {
		set(v);
	},
});

// A call owns its element references, even if a later argument or the call throws.
let borrowed: VbaArray[] | undefined;

export function withArrayRefs<T>(invoke: () => T): T {
	const outer = borrowed;
	const locks: VbaArray[] = [];
	borrowed = locks;
	try {
		return invoke();
	} finally {
		borrowed = outer;
		for (const store of locks) store.locked--;
	}
}

/** A reference to an element of an array: `Foo a(i)` with a ByRef parameter. */
export function refItem<T>(array: T[], ...indices: number[]): Ref<T> {
	const store = arrayStore(array);
	if (store && borrowed) {
		store.offset(indices);
		store.locked++;
		borrowed.push(store);
	}
	return elementRef(array, indices);
}

/** An immediate store never borrows the element for the duration of a call. */
export function elementRef<T>(array: T[], indices: number[]): Located<T> {
	const last = indices.length - 1;
	const row = (): Record<number, T> => {
		let target: unknown = array;
		for (let i = 0; i < last; i++) target = (target as unknown[])[indices[i] as number];
		return target as Record<number, T>;
	};
	const at = indices[last] as number;
	return {
		[LOCATION]: { owner: array, key: indices },
		get value(): T {
			return row()[at] as T;
		},
		set value(v: T) {
			row()[at] = v;
		},
	};
}

/** A reference to a property or field: `Foo p.X` with a ByRef parameter. */
export function refProp<T extends object, K extends keyof T>(target: T, key: K): Ref<T[K]>;
/** A private field of the class itself, which `keyof this` leaves out. */
export function refProp(target: object, key: string): Ref<any>;
export function refProp<T extends object, K extends keyof T>(target: T, key: K): Located<T[K]> {
	return {
		[LOCATION]: { owner: target, key },
		get value(): T[K] {
			return target[key];
		},
		set value(v: T[K]) {
			target[key] = v;
		},
	};
}

/** `withArrayRefs` for a call that waits: the elements stay borrowed until it has answered. */
export async function withArrayRefsAsync<T>(invoke: () => T | Promise<T>): Promise<T> {
	const outer = borrowed;
	const locks: VbaArray[] = [];
	borrowed = locks;
	try {
		return await invoke();
	} finally {
		borrowed = outer;
		for (const store of locks) store.locked--;
	}
}
