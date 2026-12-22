// Native values of translated code <-> the runtime's `Value`s. Translated TypeScript holds plain
// JavaScript values (numbers, strings, booleans, `undefined` for Empty, `null` for Nothing, the
// `Null` marker, `VbDate`, arrays from `newArray`, objects); a helper that calls the runtime
// converts its arguments with `toValue` and its result with `fromValue`.
import {
	MISSING_CODE,
	VT,
	letAs,
	type VNum,
	type VStr,
	NULL,
	NOTHING,
	NULL_STR,
	curToNumber,
	counted,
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
import { DEFAULT_GET, DEFAULT_LET, DISPATCH_PREFIX, RESULT_TYPES } from '../bridge/names';
import { arrayStore, wrapArray, type ElementCodec } from './array-store';
import { boundary, outgoing } from './boundary';
import { DEFAULT_MEMBER_NAMES, dispatchName, find, read, terminatorOf } from './lookup';
import { runtimeObject, runtimeView } from './runtime-object';
import { session } from './session';
import { Instance, owners } from './references';
import type { LongLong } from './types';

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

/**
 * Numeric Variant payloads keep the VBA tag (and exact fixed point data) between
 * runtime calls. Large typed values can use the same representation until a JS boundary.
 */
class NumericVariant {
	readonly #value: VNum;
	constructor(value: VNum) {
		this.#value = value;
	}
	static unwrap(value: NumericVariant): VNum {
		return value.#value;
	}
	toJSON(): number {
		return this.valueOf();
	}
	valueOf(): number {
		return fromValue(this.#value) as number;
	}
	toString(): string {
		return toStr(this.#value, session());
	}
}

/** JS strings have no room for the final byte of an odd-length VBA string. */
class ByteString {
	constructor(readonly source: VStr) {}
	toString(): string {
		return this.source.v;
	}
}

/** The null string in a Variant, where the program can tell it from "". */
export const nullStringValue: Variant = new ByteString(NULL_STR);

/** Pass an ordinary number across a native JavaScript boundary. */
export function nativeVariant(value: Variant): Variant {
	return value instanceof NumericVariant ? value.valueOf() : value;
}

// Calls between translated procedures are synchronous. Keep subtype information
// for these calls, and unwrap a numeric result at a JavaScript entry point.
let variantDepth = 0;

export function variantCall<T>(invoke: () => T): T {
	variantDepth++;
	try {
		return invoke();
	} finally {
		variantDepth--;
	}
}

export function variantResult(value: Variant): Variant {
	if (variantDepth) return value;
	return value === nullStringValue ? '' : nativeVariant(value);
}

/**
 * Call a translated standard-module LongLong function and return its exact integer as text.
 * Use the same helpers module the translation imports.
 */
export function exactLongLongResult(invoke: () => LongLong): string {
	const result: unknown = variantCall(invoke);
	if (result instanceof NumericVariant) {
		const value = NumericVariant.unwrap(result);
		if (value.vt === VT.LongLong) return value.v.toString();
	}
	if (typeof result === 'number' && Number.isSafeInteger(result)) return String(result);
	throw new TypeError('Expected an exact LongLong result from the translated function');
}

/** Reconstruct a static numeric subtype at a Variant boundary, leaving Null intact. */
export function asNumericVariant(
	value: Variant,
	type:
		| 'Byte'
		| 'Integer'
		| 'Long'
		| 'LongLong'
		| 'LongPtr'
		| 'Single'
		| 'Double'
		| 'Currency'
		| 'Decimal',
): Variant {
	if (typeof value !== 'number') return value;
	return fromVariant(letAs(type === 'LongPtr' ? VT.LongLong : VT[type], toValue(value), session()));
}

/** Leave values that already round trip through toValue as their native representation. */
export function fromVariant(v: Value): Variant {
	switch (v.vt) {
		case VT.Byte:
		case VT.Integer:
		case VT.Single:
		case VT.Currency:
		case VT.Decimal:
		case VT.LongLong:
			return new NumericVariant(v);
		case VT.Double:
			if (Number.isInteger(v.v) && v.v >= -2147483648 && v.v <= 2147483647)
				return new NumericVariant(v);
	}
	return fromValue(v);
}

/** A native Double can round-trip 15 decimal digits. Keep wider mantissas
 * (including Currency's four decimal places) and Decimal scale intact. */
export const fromStored = (v: Value): Variant =>
	v.vt === VT.Decimal ? fromVariant(v) : fromResult(v);

/** What a library function gives: a plain number, unless a Double would lose digits of it. */
export function fromResult(v: Value): Variant {
	const wide = v.vt === VT.Decimal || v.vt === VT.Currency || v.vt === VT.LongLong;
	const digits = wide ? v.v : 0n;
	return digits < -999_999_999_999_999n || digits > 999_999_999_999_999n
		? fromVariant(v)
		: fromValue(v);
}

/** A number that the member `key` of a translated class gave, with its declared type. */
export function typedResult(target: object, key: string, value: unknown): unknown {
	if (typeof value !== 'number' && value !== null) return value;
	const start = `${key.toLowerCase()}=`;
	const types = dispatchName(target, RESULT_TYPES)?.split(',');
	const vt = types?.find((t) => t.startsWith(start))?.slice(start.length);
	if (value === null) return vt === '8' ? nullStringValue : value;
	return vt ? fromVariant(letAs(Number(vt), toValue(value), session())) : value;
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
		const key = name || dispatchName(this.target, DEFAULT_GET);
		return find(this.target, key ? [key] : DEFAULT_MEMBER_NAMES) ?? noMember(name);
	}

	get(name: string, args: readonly Value[]): Value {
		const key = this.member(name);
		const value = read(this.target, key);
		if (typeof value === 'function') {
			// A translated class takes numbers with their VBA types.
			const keeps = dispatchName(this.target, `${DISPATCH_PREFIX}params:${key.toLowerCase()}`);
			const given =
				keeps === undefined
					? (a: Value) => outgoing(this.target, a, boundary.exact ? fromStored(a) : fromValue(a))
					: fromStored;
			if (name === '' && args.length < value.length) throw new VbaRuntimeError(450);
			const result = (value as (...a: unknown[]) => unknown).apply(this.target, args.map(given));
			return toValue(typedResult(this.target, key, result));
		}
		return toValue(typedResult(this.target, key, value));
	}

	call(name: string, args: readonly Value[]): Value {
		return this.get(name, args);
	}

	/**
	 * The default member read with no arguments, as a Let reads it: error 450 when it is a method
	 * that needs arguments (a Collection's `Item`), as in Office.
	 */
	getDefault(): Value {
		return this.get('', []);
	}

	let(name: string, _args: readonly Value[], value: Value): void {
		const key = name || dispatchName(this.target, DEFAULT_LET);
		// A Property Set cannot perform a Let. The runtime tries the getter's result instead.
		if (!key && dispatchName(this.target, DEFAULT_GET)) throw new VbaRuntimeError(451);
		const member = find(this.target, key ? [key] : ['Value', '_Default']) ?? noMember(name);
		if (!Reflect.set(this.target, member, outgoing(this.target, value, fromVariant(value))))
			throw new VbaRuntimeError(451);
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
		const owner = owners.get(target) ?? (terminatorOf(target) ? new Instance(target) : undefined);
		if (owner) {
			owners.set(target, owner);
			counted(
				Object.assign(adapter, {
					retain: () => owner.retain(),
					release: () => owner.release(),
					escape: () => owner.escape(),
				}),
			);
		}
		adapters.set(target, adapter);
	}
	return adapter;
}

/**
 * The default member of a native object, read once as a value (`_Default`, `Value` or `Item`, see
 * `DEFAULT_MEMBER_NAMES`): error 438 when it has none, 450 when it is a method that needs
 * arguments.
 */
export function readDefault(target: object): unknown {
	const bridge = runtimeObject(target);
	return bridge ? bridge.invoke('get', '', []) : fromVariant(adapt(target).getDefault());
}

/** A native value as a runtime `Value`. Arrays are shared, not copied. */
export function toValue(x: unknown): Value {
	if (x === null) return NOTHING;
	if (x instanceof NumericVariant) return NumericVariant.unwrap(x);
	if (x instanceof ByteString) return x.source;
	if (x === Null) return NULL;
	if (x instanceof VbDate) return vDate(x.serial);
	if (x instanceof VbErrorValue) return vErr(x.code);
	if (typeof x === 'object') {
		const store = arrayStore(x);
		if (store) return vArr(store);
		return vObj(runtimeObject(x)?.object ?? adapt(x));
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
		case VT.String:
			return v.tailByte === undefined ? v.v : new ByteString(v);
		case 9:
			return v.v instanceof NativeObject ? v.v.target : v.v && runtimeView(v.v);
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
export const codec: ElementCodec = { toValue, fromValue: fromStored, fromVariant };

/** `variantCall` for a function that waits: numeric subtypes last until it has answered. */
export async function variantCallAsync<T>(invoke: () => T | Promise<T>): Promise<T> {
	variantDepth++;
	try {
		return await invoke();
	} finally {
		variantDepth--;
	}
}

/** `exactLongLongResult` for a function that waits. */
export async function exactLongLongResultAsync(
	invoke: () => LongLong | Promise<LongLong>,
): Promise<string> {
	const result = await variantCallAsync(invoke);
	return exactLongLongResult(() => result);
}
