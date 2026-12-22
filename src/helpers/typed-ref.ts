// A variable of a declared type passed ByRef for a Variant parameter. The parameter is that
// variable: what the procedure stores converts to its type, and a read gives a Variant of that type.
import { letAs, VbaRuntimeError, VT } from 'vba-interpreter/runtime';
import type { VbaTypeName } from '../bridge/types';
import { setReference } from './implicit';
import { session } from './session';
import { LOCATION, type Located, type Ref } from './types';
import { asNumericVariant, fromStored, toValue, type Variant } from './values';

type StoredType = Exclude<VbaTypeName, 'Variant'>;
type AnyClass = abstract new (...args: never[]) => object;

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
	const vt = type === 'LongPtr' ? VT.LongLong : VT[type];
	const convert = (value: Variant): Variant => {
		const v = toValue(value);
		if (vt !== VT.Object) return fromStored(letAs(vt, v, session()));
		if (v.vt !== VT.Object) throw new VbaRuntimeError(v.vt === VT.Empty ? 91 : 13);
		return setReference(value, ...classes);
	};
	return {
		[LOCATION]: { ref: place },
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
