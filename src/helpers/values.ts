// Native values of translated code <-> the runtime's `Value`s. Translated TypeScript holds plain
// JavaScript values (numbers, strings, booleans, `undefined` for Empty, `null` for Nothing, the
// `Null` marker, `VbDate`, arrays from `newArray`, objects); a helper that calls the runtime
// converts its arguments with `toValue` and its result with `fromValue`.
import {
	MISSING_CODE,
	NULL,
	NOTHING,
	curToNumber,
	decToNumber,
	fromJs,
	noMember,
	toStr,
	vArr,
	VbaRuntimeError,
	vDate,
	vDbl,
	vErr,
	vLng,
	vObj,
	type Value,
	type VbaObject,
} from 'vba-interpreter/runtime';
import { arrayStore, wrapArray, type ElementCodec } from './array-store';
import { DEFAULT_MEMBER_NAMES, find, read } from './lookup';
import { session } from './session';

/** VBA's Variant: any value. Variant code is late bound, as it is in VBA. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Variant = any;
/** VBA's `Object`: any object, members bound at run time. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type VbObject = any;

/** VBA's `Nothing`: the object reference to no object. */
export const Nothing: VbObject = null;
/** VBA's `Empty`: the value of a Variant never assigned. */
export const Empty: Variant = undefined;

/** VBA's `Null` (no valid data), distinct from `Nothing` and `Empty`. */
export class VbNull {
	static readonly instance = new VbNull();
	private constructor() {}
	toString(): string {
		return 'Null';
	}
}

/** The `Null` value. */
export const Null: Variant = VbNull.instance;

/** A VBA Date: an OLE date serial (days since 30 December 1899, time as the fraction). */
export class VbDate {
	constructor(readonly serial: number) {}
	/** The serial, so dates compare with `<` and `>`. */
	valueOf(): number {
		return this.serial;
	}
	/** The date as `CStr` writes it in the current regional settings. */
	toString(): string {
		return toStr(vDate(this.serial), session());
	}
}

/** The Date a variable starts with: 0, which is 30 December 1899 midnight. */
export const ZeroDate = new VbDate(0);

/** An Error value (`CVErr(n)`). */
export class VbErrorValue {
	constructor(readonly code: number) {}
	toString(): string {
		return `Error ${this.code}`;
	}
}

/** The default of an omitted Optional Variant with no explicit default. */
export const Missing = Object.freeze(new VbErrorValue(MISSING_CODE));

const passedEmpty = Symbol('VBA supplied Empty');

/** Keep an explicitly passed Empty from taking a JavaScript default parameter. */
export const optionalValue = (value: Variant): Variant =>
	value === undefined ? passedEmpty : value;

/** Restore the ordinary representation of Empty after parameter defaults have run. */
export const unwrapOptionalValue = (value: Variant): Variant =>
	value === passedEmpty ? undefined : value;

/** A native object (a translated class, a host object) as the runtime sees it. */
class NativeObject implements VbaObject {
	constructor(readonly target: object) {}

	typeName(): string {
		const ctor = (this.target as { constructor?: { name?: string } }).constructor;
		return ctor && ctor !== Object && ctor.name ? ctor.name : 'Object';
	}

	/** The key of member `name` (`''`: the default member), found as `vbMember` finds it. */
	private member(name: string): string {
		return find(this.target, name === '' ? DEFAULT_MEMBER_NAMES : [name]) ?? noMember(name);
	}

	get(name: string, args: readonly Value[]): Value {
		const value = read(this.target, this.member(name));
		if (typeof value === 'function') {
			return toValue(
				(value as (...a: unknown[]) => unknown).apply(this.target, args.map(fromValue)),
			);
		}
		return toValue(value);
	}

	call(name: string, args: readonly Value[]): Value {
		return this.get(name, args);
	}

	/**
	 * The default member read with no arguments, as a Let reads it: error 450 when it is a method
	 * that needs arguments (a Collection's `Item`), as in Office.
	 */
	getDefault(): Value {
		const value = read(this.target, this.member(''));
		if (typeof value === 'function' && value.length > 0) throw new VbaRuntimeError(450);
		return this.get('', []);
	}

	let(name: string, _args: readonly Value[], value: Value): void {
		(this.target as Record<string, unknown>)[this.member(name)] = fromValue(value);
	}

	set(name: string, args: readonly Value[], value: Value): void {
		this.let(name, args, value);
	}

	enumerate(): Iterable<Value> {
		const iterable = this.target as Partial<Iterable<unknown>>;
		if (typeof iterable[Symbol.iterator] !== 'function') return noMember('_NewEnum');
		return [...(iterable as Iterable<unknown>)].map(toValue);
	}

	identity(): unknown {
		return this.target;
	}
}

const adapters = new WeakMap<object, NativeObject>();

/** The runtime object for a native object (the same adapter every time). */
function adapt(target: object): NativeObject {
	let adapter = adapters.get(target);
	if (!adapter) {
		adapter = new NativeObject(target);
		adapters.set(target, adapter);
	}
	return adapter;
}

/**
 * The default member of a native object, read once as a value (`_Default`, `Value` or `Item`, see
 * `DEFAULT_MEMBER_NAMES`): error 438 when it has none, 450 when it is a method that needs
 * arguments.
 */
export const readDefault = (target: object): unknown => fromValue(adapt(target).getDefault());

/** A native value as a runtime `Value`. Arrays are shared, not copied. */
export function toValue(x: unknown): Value {
	if (x === null) return NOTHING;
	if (x === Null) return NULL;
	if (x instanceof VbDate) return vDate(x.serial);
	if (x instanceof VbErrorValue) return vErr(x.code);
	if (typeof x === 'object') {
		const store = arrayStore(x);
		if (store) return vArr(store);
		return vObj(adapt(x));
	}
	if (typeof x === 'function') return vObj(adapt(x));
	// A whole number is a Long (the type most VBA code declares), anything else a Double.
	if (typeof x === 'number') {
		return Number.isInteger(x) && x >= -2147483648 && x <= 2147483647 ? vLng(x) : vDbl(x);
	}
	return fromJs(x);
}

/** A runtime `Value` as the native value translated code holds. */
export function fromValue(v: Value): unknown {
	switch (v.vt) {
		case 0:
			return undefined;
		case 1:
			return Null;
		case 6:
			return curToNumber(v.v);
		case 7:
			return new VbDate(v.v);
		case 9:
			return v.v instanceof NativeObject ? v.v.target : v.v;
		case 10:
			return new VbErrorValue(v.v);
		case 14:
			return decToNumber({ m: v.v, s: v.s });
		case 20:
			return Number(v.v);
		case 36:
			return v.v;
		case 8192:
			return wrapArray(v.v, codec);
		default:
			return v.v;
	}
}

/** The codec arrays use for their elements. */
export const codec: ElementCodec = { toValue, fromValue };
