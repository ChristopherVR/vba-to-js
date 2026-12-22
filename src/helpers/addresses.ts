// VarPtr, StrPtr and AddressOf: opaque numbers from the session's made-up address space. A program
// can compare them and test them for zero, and nothing can read or write through them. The same
// storage has the same number while it is alive: a cell is its own storage, a module variable is
// known by its name, and a property, a record field or an array element by what it belongs to.
import { VbaRuntimeError, vLLng, type AddressSpace, type VbaArray } from 'vba-interpreter/runtime';
import { arrayStore } from './array-store';
import { copy, isRecord } from './arrays';
import { lib } from './library-adapter';
import { CStr } from './library-text';
import { session } from './session';
import { LOCATION, type Located, type LongPtr, type NullableString, type Ref } from './types';
import { fromValue, type Variant } from './values';

/** The null string, which only StrPtr tells from "": `vbNullString` where a place can hold it. */
export const NullString: NullableString = null;

/** InputBox for a place that can hold the null string, which is what a cancelled dialog gives. */
export const InputBoxText = lib<
	(prompt: Variant, title?: Variant, defaultText?: Variant, ...rest: Variant[]) => NullableString
>('InputBox', 0, false, 'text');

/** A place that can hold the null string as one that holds text, and the other way round. */
export function textRef(place: Ref<NullableString> | Ref<string>): Located<string> {
	return {
		[LOCATION]: { ref: place },
		get value() {
			return place.value ?? '';
		},
		set value(value: string) {
			place.value = value ?? '';
		},
	};
}

/** Keys of what has no object of its own: variables by name, the properties of an instance. */
const named = new WeakMap<AddressSpace, Map<string, object>>();
const owned = new WeakMap<object, Map<PropertyKey, object>>();
/** A record that took the place of another one by assignment keeps its address. */
const places = new WeakMap<object, object>();

function keyIn<K>(map: Map<K, object>, name: K): object {
	let key = map.get(name);
	if (!key) map.set(name, (key = {}));
	return key;
}

function keysOf<T extends object, K>(maps: WeakMap<T, Map<K, object>>, of: T): Map<K, object> {
	let keys = maps.get(of);
	if (!keys) maps.set(of, (keys = new Map()));
	return keys;
}

const address = (at: number): LongPtr => fromValue(vLLng(BigInt(at))) as LongPtr;

const fieldAddress = (record: object, index: number): number =>
	session().addresses.of(places.get(record) ?? record, Object.keys(record).length * 24) +
	index * 24;

/** `VarPtr(x)`: the address of the storage behind a reference; error 13 for a whole array. */
export function VarPtr(place: Ref<any>): LongPtr {
	const { addresses } = session();
	let ref: Located<any> = place;
	let at = ref[LOCATION];
	while (at && 'ref' in at) {
		ref = at.ref as Located<any>;
		at = ref[LOCATION];
	}
	if (at && 'owner' in at) {
		const { owner, key } = at;
		if (Array.isArray(key)) {
			const store: VbaArray | undefined = arrayStore(owner);
			if (store) {
				store.offset(key);
				return address(addresses.element(store, key));
			}
		} else if (isRecord(owner)) {
			return address(fieldAddress(owner, Object.keys(owner).indexOf(String(key))));
		}
	}
	const value: unknown = ref.value;
	if (arrayStore(value)) throw new VbaRuntimeError(13);
	// A record's address is that of its first field.
	if (isRecord(value)) return address(fieldAddress(value, 0));
	if (!at) return address(addresses.of(ref));
	const storage =
		'name' in at
			? keyIn(keysOf(named, addresses), at.name)
			: keyIn(keysOf(owned, at.owner), String(at.key));
	return address(addresses.of(storage));
}

/** The text of each place has an address of its own, apart from the variable's. */
const texts = new WeakMap<AddressSpace, Map<LongPtr, object>>();

/**
 * `StrPtr(s)`: 0 for the null string. `how` gives the reference the text is read from, when the
 * program tells one address from another, and `'empty'` for a place that does not keep the null
 * string apart from "", where an empty string counts as null.
 */
export function StrPtr(value: Variant, ...how: (Ref<any> | 'empty')[]): LongPtr {
	if (value === null) return 0;
	const text = CStr(value);
	if (text === '' && value !== undefined && how.includes('empty')) return 0;
	const { addresses } = session();
	const place = how.find((h) => h !== 'empty');
	return address(addresses.of(place ? keyIn(keysOf(texts, addresses), VarPtr(place)) : {}));
}

/** `AddressOf P`: a number for the procedure, which nothing can call through. */
export const AddressOf = (procedure: (...args: never[]) => unknown): LongPtr =>
	address(session().addresses.of(procedure));

/** `a = b` for records in a project that uses VarPtr: the copy keeps the address `a` had. */
export function copyRecord<T>(value: T, target: T): T {
	const out = copy(value);
	if (isRecord(out) && isRecord(target)) places.set(out, places.get(target) ?? target);
	return out;
}
