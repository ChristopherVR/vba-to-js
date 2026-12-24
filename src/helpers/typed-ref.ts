// A variable of a declared type passed ByRef for a Variant parameter. The parameter is that
// variable: what the procedure stores converts to its type, and a read gives a Variant of that type.
import { letAs, VbaRuntimeError, VT } from 'vba-interpreter/runtime';
import { DEFAULT_GET, DEFAULT_LET, DEFAULT_SET } from '../bridge/names';
import type { VbaTypeName } from '../bridge/types';
import { arrayStore, classesOf } from './array-store';
import { asObject, type AnyClass } from './object-checks';
import { dispatchName } from './lookup';
import { session } from './session';
import { indexTuple, vbIndex } from './statements';
import { vbLetDefault } from './stores';
import { lend, refItem, typeNumber } from './byref';
import { DECLARED, LOCATION, ref, type Located, type Ref } from './types';
import { asNumericVariant, fromStored, toValue, type Variant } from './values';

type StoredType = Exclude<VbaTypeName, 'Variant'>;

const NUMBERS: ReadonlySet<string> = new Set([
	...['Byte', 'Integer', 'Long', 'LongLong', 'LongPtr'],
	...['Single', 'Double', 'Currency', 'Decimal'],
]);

/**
 * `place`, a variable declared `As type`, as a Variant parameter reads and writes it. An object
 * variable takes objects of one of its `classes` when its type names one (error 13), and a value
 * that is no object goes to the default member of the object it holds, as `o = value` does.
 */
export function typedRef(
	place: Ref<any>,
	type: StoredType,
	...classes: readonly AnyClass[]
): Located<Variant> {
	const vt = typeNumber(type);
	const convert = (value: Variant): Variant => {
		if (vt !== VT.Object) return fromStored(letAs(vt, toValue(value), session()));
		return asObject(value, ...classes);
	};
	return {
		[LOCATION]: { ref: place },
		[DECLARED]: vt,
		get value() {
			const value: Variant = place.value;
			return NUMBERS.has(type)
				? asNumericVariant(value, type as Parameters<typeof asNumericVariant>[1])
				: value;
		},
		set value(value: Variant) {
			if (vt === VT.Object && toValue(value).vt !== VT.Object) vbLetDefault(place.value, value);
			else place.value = convert(value);
		},
	};
}

/** Whether all an object of the project has for a default member is a Property Set. */
export const onlySets = (o: unknown): boolean =>
	typeof o === 'object' &&
	o !== null &&
	dispatchName(o, DEFAULT_SET) !== undefined &&
	[DEFAULT_LET, DEFAULT_GET].every((field) => dispatchName(o, field) === undefined);

/**
 * `place`, a variable declared as an object, for a ByRef Variant parameter: the parameter holds the
 * object itself, and the variable takes what it holds when the call returns. Inside
 * `withArrayRefs`, whose call it is for.
 */
export function lentRef(place: Ref<any>, ...classes: readonly AnyClass[]): Ref<Variant> {
	const to = typedRef(place, 'Object', ...classes);
	const from = lend(to);
	if (!from) return to;
	return {
		[LOCATION]: { ref: from },
		[DECLARED]: VT.Object,
		get value() {
			return from.value;
		},
		set value(value: Variant) {
			if (toValue(value).vt === VT.Object) from.value = value;
			else if (onlySets(from.value)) throw new VbaRuntimeError(450);
			else vbLetDefault(from.value, value);
		},
	} as Located<Variant>;
}

/** A late-bound index is a ByRef place only when it addresses one of our VBA arrays. */
export function refIndex(target: Variant, ...indices: Variant[]): Ref<Variant> {
	const array = arrayStore(target);
	if (!array) return ref(vbIndex(target, ...indices));
	const tuple = indexTuple(indices);
	// Validate before entering the callee, even if it never reads or writes the argument.
	array.offset(tuple);
	const place = refItem<Variant>(target, ...tuple);
	// An element declared as an object gives a value stored there to its default member.
	return array.elemVt === VT.Object ? typedRef(place, 'Object', ...classesOf(array)) : place;
}
