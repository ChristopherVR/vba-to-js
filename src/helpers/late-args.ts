// Arguments to an Object call have already run in source order. Only a translated
// method with a writable ByRef parameter may receive the caller's storage.
import { letAs, placeArguments, VbaRuntimeError, VT } from 'vba-interpreter/runtime';
import { DISPATCH_PREFIX } from '../bridge/names';
import { boundary, outgoing } from './boundary';
import { dispatchName } from './lookup';
import { NamedArgument } from './runtime-object';
import { session } from './session';
import { asObject } from './object-checks';
import { LOCATION, ref, type Located, type Ref } from './types';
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

export function hostArgument(arg: Variant): Variant {
	if (arg instanceof LateReference) return arg.snapshot;
	if (arg instanceof NamedArgument && arg.value instanceof LateReference)
		return new NamedArgument(arg.name, arg.value.snapshot);
	return arg;
}

/** A value for a late-bound member of an object known only now. */
export function lateValue(target: object, value: Variant): Variant {
	if (!boundary.exact || value === undefined) return value;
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

/** An object given for a typed parameter, whose value an awaited call reads before it converts. */
export class Unread {
	constructor(
		readonly value: Variant,
		readonly convert: (value: Variant) => Variant,
	) {}
}

/** The caller's variable as a ByRef parameter of type `vt` reads it: its value, converted. */
const typedPlace = (place: Ref<Variant>, vt: number): Located<Variant> => ({
	[LOCATION]: { ref: place },
	get value() {
		return fromStored(letAs(vt, toValue(place.value), session()));
	},
	set value(value: Variant) {
		place.value = value;
	},
});

/** Resolve names and types against the selected method. A different class with the
 * same method name can have different argument names and ByRef positions. With `defer`, an object
 * a typed parameter takes the value of comes back as an {@link Unread}. */
export function memberArguments(
	target: object,
	name: string,
	args: Variant[],
	setter = false,
	defer = false,
): Variant[] {
	const metadata = (key: string) =>
		dispatchName(target, DISPATCH_PREFIX + key + ':' + name.toLowerCase());
	const signature = metadata('params');
	const params = signature === undefined ? undefined : signature ? signature.split(',') : [];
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
	return args.map((arg, i) => {
		if (arg instanceof LateReference && i >= rest) return arg;
		if (arg === Missing) return undefined;
		const writable = refs.has(String(i));
		// The value of a setter is its last parameter, whatever a ParamArray before it holds.
		const vt = Number(setter && i === args.length - 1 ? types?.at(-1) : types?.[i]);
		const value = hostArgument(arg);
		const object = toValue(value).vt === VT.Object;
		if (vt === VT.Object) asObject(value);
		if (arg instanceof LateReference && writable && (object ? !vt || vt === VT.Object : true))
			return vt && !object ? typedPlace(arg.place, vt) : arg.place;
		if (vt && vt !== VT.Object) {
			const convert = (from: Variant): Variant => {
				const typed = fromStored(letAs(vt, toValue(from), session()));
				return writable ? ref(typed) : typed;
			};
			return defer && object ? new Unread(value, convert) : convert(value);
		}
		if (writable) return ref(value);
		return params?.[i]?.endsWith('?') && value === undefined ? optionalValue(value) : value;
	});
}
