// A variable of a declared type passed ByRef for a Variant parameter. The parameter is that
// variable: what the procedure stores converts to its type, and a read gives a Variant of that type.
import { letAs, VbaRuntimeError, VT } from 'vba-interpreter/runtime';
import type { VbaTypeName } from '../bridge/types';
import { arrayStore } from './array-store';
import { isRecord } from './arrays';
import { asObject, type AnyClass } from './object-checks';
import { session } from './session';
import { typeNumber } from './byref';
import { DECLARED, LOCATION, type Located, type Ref } from './types';
import { asNumericVariant, fromStored, toValue, type Variant } from './values';

type StoredType = Exclude<VbaTypeName, 'Variant'>;

const NUMBERS: ReadonlySet<string> = new Set([
	...['Byte', 'Integer', 'Long', 'LongLong', 'LongPtr'],
	...['Single', 'Double', 'Currency', 'Decimal'],
]);

/** Whether `place` is an element of an array or a field of a record. */
function isPart(place: Located<unknown>): boolean {
	const at = place[LOCATION];
	return !!at && 'owner' in at && (arrayStore(at.owner) !== undefined || isRecord(at.owner));
}

/**
 * `place`, a variable declared `As type`, as a Variant parameter reads and writes it. An object
 * variable takes objects only, of one of its `classes` when its type names one (error 13; an
 * element of an array or a field of a record that is given a value raises 424).
 */
export function typedRef(
	place: Ref<any>,
	type: StoredType,
	...classes: readonly AnyClass[]
): Located<Variant> {
	const vt = typeNumber(type);
	const convert = (value: Variant): Variant => {
		if (vt !== VT.Object) return fromStored(letAs(vt, toValue(value), session()));
		if (toValue(value).vt !== VT.Object && isPart(place)) throw new VbaRuntimeError(424);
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
			place.value = convert(value);
		},
	};
}
