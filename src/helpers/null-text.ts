// The null string in an array of Strings and in a Variant, whose types have no room for it: the
// array's own store and a tagged Variant hold it, and `nullText` asks for it. A variable, a
// parameter and a field of a `NullableString` type simply hold null.
import { NULL_STR } from 'vba-interpreter/runtime';
import { arrayStore } from './array-store';
import { CStr } from './library-text';
import { indexTuple, vbIndex } from './statements';
import { LOCATION, type Located, type NullableString, type Ref } from './types';
import { nullStringValue, toValue, type Variant } from './values';

const isNull = (target: Variant, indices: readonly Variant[]): boolean => {
	if (indices.length === 0) return toValue(target) === NULL_STR;
	const store = arrayStore(target);
	return store?.get(indexTuple(indices)) === NULL_STR;
};

const read = (target: Variant, indices: readonly Variant[]): Variant =>
	indices.length === 0 ? target : vbIndex(target, ...indices);

/** The text of a Variant, or of the element `a(i)`, with null for the null string. */
export const nullText = (target: Variant, ...indices: Variant[]): NullableString =>
	isNull(target, indices) ? null : CStr(read(target, indices));

/** A Variant that keeps the null string of a text, or of the element `a(i)`. */
export const nullVariant = (target: Variant, ...indices: Variant[]): Variant =>
	(indices.length === 0 ? target === null : isNull(target, indices))
		? nullStringValue
		: read(target, indices);

/** A place that can hold the null string as one that holds text, and the other way round. */
export function textRef(place: Ref<NullableString> | Ref<string>): Located<string> {
	return {
		[LOCATION]: { ref: place },
		get value() {
			return place.value ?? '';
		},
		set value(value: string) {
			place.value = value ?? '';
		},
	};
}

/** `refItem(a, i)` for a parameter that can hold the null string. */
export const nullTextRef = (place: Ref<any>): Located<NullableString> => ({
	[LOCATION]: { ref: place },
	get value() {
		const at = (place as Located<unknown>)[LOCATION];
		return at && 'owner' in at && Array.isArray(at.key)
			? nullText(at.owner, ...(at.key as number[]))
			: nullText(place.value);
	},
	set value(value: NullableString) {
		place.value = value;
	},
});
