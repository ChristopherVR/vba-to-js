// Every digit of a LongLong, a Currency or a Decimal at the boundary with JavaScript, for projects
// translated with `exactNumbers`. `bigint` gives a LongLong as a BigInt; a Currency or a Decimal,
// which has decimals, is always text ("900000000000000.0001", with a point whatever the regional
// settings). `string` gives all three as text. Inside translated code nothing changes.
import {
	VbaRuntimeError,
	VT,
	curToString,
	decFromString,
	decToString,
	escape,
	letAs,
	vDec,
	type Value,
	type VbaArray,
} from 'vba-interpreter/runtime';
import { arrayStore, readElement } from './array-store';
import { EXACT_MEMBERS } from '../bridge/names';
import { boundary } from './boundary';
import { owners } from './references';
import { session } from './session';
import { trapMembers } from './trapped';
import type { Ref } from './types';
import { asNumericVariant, fromStored, nativeVariant, toValue, type Variant } from './values';

/** The form of the numbers a JavaScript number cannot hold. */
export type ExactForm = 'bigint' | 'string';
/** What JavaScript may give for a LongLong, a Currency or a Decimal. */
export type ExactInput = bigint | number | string;
/** The declared types that can hold more digits than a JavaScript number. */
export type ExactType = 'LongLong' | 'Currency' | 'Decimal';

let form: ExactForm | undefined;
/** The project's own classes, whose members take numbers as translated code holds them. */
const translated = new WeakSet<object>();

/**
 * Written at the end of each module of a project translated with `exactNumbers`: the form its
 * numbers leave in, the class the module declares and the one of its `exact` members, which are for
 * JavaScript and so raise VBA's errors only.
 */
export function useExactNumbers(
	as: ExactForm,
	...classes: readonly (abstract new (...args: never[]) => object)[]
): void {
	form = as;
	for (const c of classes)
		if (Object.hasOwn(c, EXACT_MEMBERS)) trapMembers(c.prototype as object);
		else translated.add(c);
	boundary.exact = (target, value, usual) =>
		translated.has(target.constructor) || owners.has(target)
			? usual
			: (exactOf(value) ?? nativeVariant(usual));
}

/** The exact form of a number JavaScript would round, undefined for any other value. */
function exactOf(v: Value): bigint | string | undefined {
	switch (v.vt) {
		case VT.LongLong:
			return form === 'bigint' ? v.v : String(v.v);
		case VT.Currency:
			return curToString(v.v);
		case VT.Decimal:
			return decToString({ m: v.v, s: v.s });
		default:
			return undefined;
	}
}

/** A stored value with its declared type: a small one is held as a plain number. */
const typed = (value: Variant, type: ExactType | undefined): Value =>
	toValue(type ? asNumericVariant(value, type) : value);

/** A LongLong as a BigInt. */
export function exactInteger(value: Variant): bigint {
	const v = typed(value, 'LongLong');
	if (v.vt !== VT.LongLong) throw new VbaRuntimeError(13);
	return v.v;
}

/** A number as decimal text, with every digit and a point as the decimal symbol. */
export function exactText(value: Variant, type: ExactType): string {
	const v = typed(value, type);
	if (v.vt === VT.LongLong) return String(v.v);
	const text = exactOf(v);
	if (typeof text !== 'string') throw new VbaRuntimeError(13);
	return text;
}

/** Whatever a Variant holds, or a declared type's value; an array is copied with its elements. */
export function exactVariant(value: Variant, type?: ExactType): Variant {
	const store = arrayStore(value);
	if (store) return elements(store, []);
	return exactOf(typed(value, type)) ?? nativeVariant(value);
}

/** What a copy for JavaScript holds, out of the count of references. */
function kept(v: Value): Variant {
	escape(v);
	return fromStored(v);
}

/** The elements of an array from its lower bound up, one nested JavaScript array per dimension. */
function elements(
	store: VbaArray,
	at: readonly number[],
	exact: (v: Value) => Variant = (v) => exactOf(v) ?? exactVariant(kept(v)),
): Variant[] {
	const bound = store.bounds[at.length];
	const out: Variant[] = [];
	if (!bound) return out;
	for (let i = bound.lo; i <= bound.hi; i++) {
		const index = [...at, i];
		if (index.length < store.bounds.length) out.push(elements(store, index, exact));
		else out.push(exact(readElement(store, index)));
	}
	return out;
}

/** The fields of a record that hold large numbers, or records and arrays of them. */
export interface ExactShape {
	readonly [field: string]: ExactType | ExactShape | null;
}

/** A copy of a record (or of an array of them) with every digit of the fields `shape` names. */
export function exactRecord(value: Variant, shape: ExactShape): Variant {
	if (typeof value !== 'object' || value === null) return value;
	const store = arrayStore(value);
	if (store) return elements(store, [], (v) => exactRecord(fromStored(v), shape));
	const out: Record<string, Variant> = { ...(value as Record<string, Variant>) };
	for (const [field, type] of Object.entries(shape))
		out[field] =
			typeof type === 'string' || type === null
				? exactVariant(out[field], type ?? undefined)
				: exactRecord(out[field], type);
	return out;
}

/** What a host's member receives. */
export const hostNumber = exactVariant;

/**
 * A BigInt, a number or decimal text from JavaScript as a LongLong, a Currency or a Decimal:
 * error 13 for other text and 6 for a number out of range, as VBA raises. An omitted argument
 * stays omitted, and a value translated code made is taken as it is.
 */
export function fromExact(value: unknown, type: ExactType): Variant {
	if (value === undefined) return undefined;
	let v: Value;
	if (typeof value === 'bigint' || typeof value === 'string') {
		const { m, s } = decFromString(decimal(String(value)));
		v = vDec(m, s);
	} else v = toValue(value);
	return fromStored(letAs(VT[type], v, session()));
}

function decimal(text: string): string {
	if (text.length > 64 || !/^\s*[+-]?(\d+\.?\d*|\.\d+)\s*$/.test(text))
		throw new VbaRuntimeError(13);
	return text;
}

/**
 * JavaScript's array for an array of large numbers, whose elements VBA reads and writes as
 * `fromExact` and an exact member do. An array translated code made is taken as it is.
 */
export function exactArray(value: Variant, type: ExactType): Variant {
	if (!Array.isArray(value) || arrayStore(value)) return value;
	const isElement = (key: string | symbol): boolean => typeof key === 'string' && /^\d+$/.test(key);
	return new Proxy(value, {
		get(target, key, receiver) {
			const item: unknown = Reflect.get(target, key, receiver);
			if (!isElement(key)) return item;
			return Array.isArray(item) ? exactArray(item, type) : fromExact(item, type);
		},
		set: (target, key, item: Variant) =>
			Reflect.set(target, key, isElement(key) ? exactVariant(item, type) : item),
	});
}

/** JavaScript's `{ value }` for a ByRef parameter, read and written in its exact form. */
export function exactCell(
	cell: Ref<Variant> | undefined,
	type?: ExactType,
	array = false,
): Variant {
	if (cell === undefined) return undefined;
	return {
		get value() {
			if (type && array) return exactArray(cell.value, type);
			return type ? fromExact(cell.value, type) : cell.value;
		},
		set value(next: Variant) {
			cell.value = exactVariant(next, type);
		},
	};
}
