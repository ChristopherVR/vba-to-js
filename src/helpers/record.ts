// The runtime's LSet copies the memory image of a record made of fixed strings.
// Translated fields already have their declared lengths. Keep the original storage
// in place so that a With block or a ByRef alias sees the new field values.
import { Udt, VT, defineUdt, notSupported, lsetRecord, vStr, vUdt } from 'vba-interpreter/runtime';
import { validFixedStringWidth } from '../bridge/fixed-string';
import { image as typedImage, restore, type Layout } from './record-image';

interface Field {
	readonly owner: Record<string, unknown>;
	readonly key: string;
	readonly text: string;
}

/** Flatten nested fields in declaration order, just as the runtime lays them out. */
function image(record: object) {
	const fields: Field[] = [];
	const seen = new Set<object>();
	function collect(value: unknown): void {
		if (
			typeof value !== 'object' ||
			!value ||
			Object.getPrototypeOf(value) !== Object.prototype ||
			seen.has(value)
		)
			return notSupported('LSet of a user-defined type');
		seen.add(value);
		for (const key of Object.keys(value)) {
			const part: unknown = Object.getOwnPropertyDescriptor(value, key)?.value;
			if (typeof part === 'string' && validFixedStringWidth(part.length))
				fields.push({ owner: value as Record<string, unknown>, key, text: part });
			else collect(part);
		}
	}
	collect(record);
	const type = defineUdt(
		'Record',
		fields.map(({ text }, i) => ({
			name: String(i),
			vt: VT.String,
			fixedLength: text.length,
		})),
	);
	return {
		fields,
		value: new Udt(
			type,
			fields.map(({ text }) => vStr(text)),
		),
	};
}

/**
 * `LSet a = b` between records: the memory of `b` copied over that of `a`. The layouts give the
 * declared field types; without them both are records of fixed strings alone.
 */
export function LSetRecord(target: object, source: object, to?: Layout, from?: Layout): void {
	if (to && from) {
		const typed = typedImage(target, to);
		const other = typedImage(source, from);
		if (typed.vt !== VT.UserDefinedType || other.vt !== VT.UserDefinedType) return;
		lsetRecord(typed.v, other);
		return restore(target, typed);
	}
	const { fields, value } = image(target);
	lsetRecord(value, vUdt(image(source).value));
	fields.forEach(({ owner, key }, i) => {
		const field = value.values[i];
		if (field?.vt === VT.String) owner[key] = field.v;
	});
}
