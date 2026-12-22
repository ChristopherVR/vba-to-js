// A variable of a declared type passed ByRef for a Variant parameter. The parameter is that
// variable: what the procedure stores converts to its type, and a read gives a Variant of that type.
import { letAs, VT } from 'vba-interpreter/runtime';
import type { VbaTypeName } from '../bridge/types';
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

/**
 * `place`, a variable declared `As type`, as a Variant parameter reads and writes it. An object
 * variable takes objects only, of one of its `classes` when its type names one (error 13).
 */
export function typedRef(
	place: Ref<any>,
	type: StoredType,
	...classes: readonly AnyClass[]
): Located<Variant> {
	const vt = typeNumber(type);
	const convert = (value: Variant): Variant => {
		return vt === VT.Object
			? asObject(value, ...classes)
			: fromStored(letAs(vt, toValue(value), session()));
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
