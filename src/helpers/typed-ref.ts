// A variable of a declared type passed ByRef for a Variant parameter. The parameter is that
// variable: what the procedure stores converts to its type, and a read gives a Variant of that type.
import { letAs, VT } from 'vba-interpreter/runtime';
import type { VbaTypeName } from '../bridge/types';
import { arrayStore, classesOf } from './array-store';
import { asObject, type AnyClass } from './object-checks';
import { session } from './session';
import { indexTuple, vbIndex } from './statements';
import { vbLetDefault } from './stores';
import { refItem, typeNumber } from './byref';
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
