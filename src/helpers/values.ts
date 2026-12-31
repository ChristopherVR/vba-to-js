// Native values of translated code <-> the runtime's `Value`s. Translated TypeScript holds plain
// JavaScript values (numbers, strings, booleans, `undefined` for Empty, `null` for Nothing, the
// `Null` marker, `VbDate`, arrays from `newArray`, objects); a helper that calls the runtime
// converts its arguments with `toValue` and its result with `fromValue`.
import {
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
import { nativeNumber, outgoing } from './boundary';
import { isForm } from './form-registry';
import { defaultNames, dispatchName, find, hasMethod, read, terminatorOf } from './lookup';
import { runtimeObject, runtimeView } from './runtime-object';
import { session } from './session';
import { Instance, owners } from './references';
import { Null, VbDate, VbErrorValue, type Variant } from './value-types';

export * from './value-types';

/** The text Node's `console.log` shows for an object. */
const INSPECT = Symbol.for('nodejs.util.inspect.custom');

/**
 * Numeric Variant payloads keep the VBA tag (and exact fixed point data) between
 * runtime calls. Large typed values can use the same representation until a JS boundary.
 * JavaScript that reads one from a variable or a field can calculate with it as with a number
 * and gets every digit as text; where a number would lose digits, that is error 6.
 */
export class NumericVariant {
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
		return nativeNumber(this.#value);
	}
	/** `${total}` is text with every digit; `total + 1` and `total > 1` calculate. */
	[Symbol.toPrimitive](hint: string): number | string {
		return hint === 'string' ? this.toString() : this.valueOf();
	}
	[INSPECT](): string {
		return this.toString();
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

/** Pass an ordinary number across a native JavaScript boundary: error 6 if it lost digits. */
export function nativeVariant(value: Variant): Variant {
	return value instanceof NumericVariant ? value.valueOf() : value;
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

/** A native object (a translated class, a host object) as the runtime sees it. */
class NativeObject implements VbaObject {
	constructor(readonly target: object) {}

	typeName(): string {
		const ctor = (this.target as { constructor?: { name?: string } }).constructor;
		return ctor && ctor !== Object && ctor.name ? ctor.name : 'Object';
	}

	/** The key of member `name` (`''`: the default member), found as `vbMember` finds it. */
	private member(name: string): string {
		return (
			find(this.target, name ? [name] : defaultNames(this.target, DEFAULT_GET)) ?? noMember(name)
		);
	}

	get(name: string, args: readonly Value[]): Value {
		const key = this.member(name);
		const value = read(this.target, key);
		if (typeof value === 'function') {
			// A translated class takes numbers with their VBA types.
			const keeps = dispatchName(this.target, `${DISPATCH_PREFIX}params:${key.toLowerCase()}`);
			const given =
				keeps === undefined ? (a: Value) => outgoing(this.target, a, fromStored(a)) : fromStored;
			if (name === '' && args.length < value.length)
				throw new VbaRuntimeError(dispatchName(this.target, DEFAULT_GET) ? 449 : 450);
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
		const names = key ? [key] : defaultNames(this.target, DEFAULT_LET, ['Value', '_Default']);
		const member = find(this.target, names) ?? noMember(name);
		if (hasMethod(this.target, member)) return this.passes(member, value);
		if (!Reflect.set(this.target, member, outgoing(this.target, value, fromVariant(value))))
			throw new VbaRuntimeError(451);
	}

	/** `cell = v` where the Property Let has indices: those that are optional are left out. */
	private passes(member: string, value: Value): void {
		const method = read(this.target, member) as (...args: unknown[]) => unknown;
		const names = dispatchName(this.target, `${DISPATCH_PREFIX}params:${member.toLowerCase()}`);
		const indices = names?.split(',').slice(0, -1) ?? [];
		if (!names || indices.some((n) => !/[?*]$/.test(n))) throw new VbaRuntimeError(449);
		const given = indices.filter((n) => !n.endsWith('*')).map(() => undefined);
		Reflect.apply(method, this.target, [
			...given,
			outgoing(this.target, value, fromVariant(value)),
		]);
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
		const owner =
			owners.get(target) ??
			(terminatorOf(target) || isForm(target) ? new Instance(target) : undefined);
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
 * `defaultNames`): error 438 when it has none, 450 when it is a method that needs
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
