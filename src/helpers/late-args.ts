// Arguments to an Object call have already run in source order. Only a translated
// method with a writable ByRef parameter may receive the caller's storage.
import { letAs, placeArguments, VbaRuntimeError, VT, type Value } from 'vba-interpreter/runtime';
import { DISPATCH_PREFIX, FIELD_MEMBER, NO_RESULT } from '../bridge/names';
import { outgoing } from './boundary';
import { sameType, type Converted } from './byref';
import { dispatchName, memberClasses } from './lookup';
import { NamedArgument } from './runtime-object';
import { session } from './session';
import { asObject } from './object-checks';
import type { Ref } from './types';
import {
	asNumericVariant,
	fromStored,
	Missing,
	optionalValue,
	toValue,
	type Variant,
} from './values';

/** The caller's storage as an argument, with the value it had. */
export class LateReference {
	constructor(
		readonly place: Ref<Variant>,
		readonly snapshot: Variant,
	) {}
}

/** A candidate ByRef argument, with its value at evaluation time for native receivers. */
export function lateRef(
	place: Ref<Variant>,
	type?: Parameters<typeof asNumericVariant>[1],
): unknown {
	const value = place.value;
	return new LateReference(place, type ? asNumericVariant(value, type) : value);
}

/** An Optional parameter given on: missing here, it is missing there too and takes no default. */
export const passedOn = (value: Variant): Variant =>
	value === Missing ? (new LateReference({ value }, value) as unknown as Variant) : value;

export function hostArgument(arg: Variant): Variant {
	if (arg instanceof LateReference) return arg.snapshot;
	if (arg instanceof NamedArgument && arg.value instanceof LateReference)
		return new NamedArgument(arg.name, arg.value.snapshot);
	return arg;
}

/** A value for a late-bound member of an object known only now. */
export function lateValue(target: object, value: Variant): Variant {
	if (value === undefined) return value;
	if (value instanceof NamedArgument)
		return new NamedArgument(value.name, lateValue(target, value.value));
	return outgoing(target, toValue(value), value);
}

/** A dispatch signature spells optional parameters as name? and a ParamArray as name*. */
function place(args: Variant[], params: string[]): Variant[] {
	const rest = params.at(-1)?.endsWith('*');
	if (rest) params.pop();
	const names = params.map((p) => p.replace(/\?$/, ''));
	const required = params.filter((p) => !p.endsWith('?')).length;
	const positional: Variant[] = [];
	const named = new Map<string, Variant>();
	for (const arg of args) {
		if (arg instanceof NamedArgument) named.set(arg.name.toLowerCase(), arg.value);
		else positional.push(arg);
	}
	if (!rest && positional.length > params.length) throw new VbaRuntimeError(450);
	const slots = placeArguments(positional, named, names, Missing, required);
	if (slots.length < required || slots.slice(0, required).includes(Missing))
		throw new VbaRuntimeError(449);
	return slots;
}

/** Errors of a value that has no simple value of its own: Nothing, no default member, Null. */
const NO_VALUE: ReadonlySet<number> = new Set([91, 94, 438, 450]);

/**
 * `value` for a member of type `vt`, which a late-bound call converts itself: error 13 for one that
 * does not convert, where only a number too large keeps its own.
 */
export function lateLet(vt: number, value: Variant): Value {
	return refusing(() => letAs(vt, toValue(value), session()));
}

export function refusing<T>(convert: () => T): T {
	try {
		return convert();
	} catch (e) {
		throw e instanceof VbaRuntimeError && NO_VALUE.has(e.number) ? new VbaRuntimeError(13) : e;
	}
}

/** An object given for a typed parameter, whose value an awaited call reads before it converts. */
export class Unread {
	constructor(
		readonly value: Variant,
		readonly convert: (value: Variant) => Variant,
	) {}
}

/** Resolve names and types against the selected method. A different class with the
 * same method name can have different argument names and ByRef positions. `converted` holds the
 * values given to ByRef parameters. With `defer`, an object a typed parameter takes the
 * value of comes back as an {@link Unread}. */
export function memberArguments(
	target: object,
	name: string,
	args: Variant[],
	converted: Converted,
	setter = false,
	defer = false,
): Variant[] {
	const metadata = (key: string) =>
		dispatchName(target, DISPATCH_PREFIX + key + ':' + name.toLowerCase());
	const signature = metadata('params');
	const params =
		signature === undefined
			? undefined
			: signature && signature !== NO_RESULT && signature !== FIELD_MEMBER
				? signature.split(',')
				: [];
	if (params && setter) {
		const value = args.pop();
		const indices = params.slice(0, -1);
		args = place(args, indices);
		// place() has taken a ParamArray, which may be empty, off the end of the list.
		while (args.length < indices.length) args.push(Missing);
		args.push(value);
	} else if (params) args = place(args, params);
	const types = metadata('types')?.split(',');
	const refs = new Set(metadata('ref')?.split(','));
	if (!params && !types && !refs.size)
		return args.map(hostArgument).map((arg) => lateValue(target, arg));
	const rest = refs.has('*') ? (params?.length ?? 0) : Infinity;
	// Once an object is to be read, what comes after it converts later still.
	let unread = false;
	return args.map((arg, i) => {
		if (arg instanceof LateReference && i >= rest) return arg;
		if (arg === Missing) return undefined;
		const writable = refs.has(String(i));
		// The value of a setter is its last parameter, whatever a ParamArray before it holds.
		const at = setter && i === args.length - 1 && types ? types.length - 1 : i;
		const vt = Number(types?.[at]);
		const place = writable && arg instanceof LateReference ? arg.place : undefined;
		if (place && !vt) return place;
		const value = place ? place.value : hostArgument(arg);
		if (vt === VT.Object && toValue(value).vt !== VT.Object) throw new VbaRuntimeError(13);
		if (vt === VT.Object) asObject(value, ...memberClasses(target, name, at));
		if (place && sameType(place, vt)) return place;
		// A late-bound call passes the variable as it is: one of another type is not converted.
		if (place && vt) throw new VbaRuntimeError(13);
		if (vt && vt !== VT.Object) {
			const convert = (from: Variant): Variant => {
				const typed = fromStored(lateLet(vt, from));
				return writable ? converted.temporary(typed) : typed;
			};
			unread ||= defer && toValue(value).vt === VT.Object;
			return unread ? new Unread(value, convert) : convert(value);
		}
		if (writable) return converted.temporary(value);
		return params?.[i]?.endsWith('?') && value === undefined ? optionalValue(value) : value;
	});
}
