// Get/Put and Len use the runtime's record codec. A translated UDT is a native
// object, so restore the declared field order and types for that one operation.
import {
	NULL_STR,
	VT,
	Udt,
	VbaArray,
	VbaRuntimeError,
	defineUdt,
	letAs,
	vArr,
	vUdt,
	type Bound,
	type UdtType,
	type Value,
	type VArr,
	type VUdt,
} from 'vba-interpreter/runtime';
import { validFixedStringWidth } from '../bridge/fixed-string';
import type { VbaTypeName } from '../bridge/types';
import { arrayStore } from './array-store';
import { session } from './session';
import { toValue, fromStored, fromVariant } from './values';

export type Field = Exclude<VbaTypeName, 'Object'>;
export type Layout = readonly (readonly [string, Field | Composite, number?])[];
export type Composite = Layout | 'Array' | { readonly array: Layout };
export const vt = (field: Field) => (field === 'LongPtr' ? VT.LongLong : VT[field]);

export function scalarField(value: unknown, type: Field) {
	// A `NullableString` field holds null for the null string.
	if (value === null && type === 'String') return NULL_STR;
	return type === 'Variant' ? toValue(value) : letAs(vt(type), toValue(value), session());
}

function ownField(target: unknown, name: string): unknown {
	if (!target || typeof target !== 'object') throw new VbaRuntimeError(13);
	const field = Object.getOwnPropertyDescriptor(target, name);
	if (!field || !('value' in field)) throw new VbaRuntimeError(13);
	return field.value;
}

/** Record arrays use native objects in their slots. The codec sees UDTs,
 * while the original array still owns allocation, locks and record factories. */
class RecordArray extends VbaArray {
	constructor(
		private readonly source: VbaArray,
		private readonly pack: (value: unknown) => VUdt,
	) {
		super(VT.UserDefinedType, [], { fixed: source.fixed, env: session() });
		this.refresh();
	}
	override redim(bounds: readonly Bound[]) {
		this.source.redim(bounds);
		this.refresh();
	}
	private refresh() {
		this.bounds = this.source.bounds;
		this.data = this.source.data.map((item) => this.pack(fromStored(item)));
	}
	restore() {
		this.data.forEach((value, i) => restore(fromStored(this.source.data[i]!), value));
	}
}

/** Share scalar array storage, including dimensions and the dynamic-array
 * descriptor. A record type is shared across all instances in a transfer. */
export function image(value: unknown, layout: Composite): VUdt | VArr {
	const s = session();
	const types = new Map<Layout, UdtType>();
	let fields = 0,
		widthTotal = 0;
	function record(target: unknown, layout: Layout, depth: number): VUdt {
		if (depth > Math.min(128, s.limits.maxCallDepth)) throw new VbaRuntimeError(28);
		fields += layout.length;
		if (fields > s.limits.maxArrayElements) throw new VbaRuntimeError(7);
		let type = types.get(layout);
		if (!type) {
			type = defineUdt(
				'Record',
				layout.map(([name, kind, width]) => {
					if (width !== undefined && (kind !== 'String' || !validFixedStringWidth(width)))
						throw new VbaRuntimeError(5);
					const tag =
						typeof kind === 'string' && kind !== 'Array'
							? vt(kind)
							: kind === 'Array' || 'array' in kind
								? VT.Array
								: VT.UserDefinedType;
					return { name, vt: tag, ...(width === undefined ? {} : { fixedLength: width }) };
				}),
				s,
			);
			types.set(layout, type);
		}
		const values = layout.map(([name, kind, width]) => {
			widthTotal += width ?? 0;
			if (widthTotal > s.limits.maxStringLength) throw new VbaRuntimeError(14);
			const field = ownField(target, name);
			return typeof kind === 'string' && kind !== 'Array'
				? scalarField(field, kind)
				: pack(field, kind, depth + 1);
		});
		return vUdt(new Udt(type, values));
	}
	function pack(target: unknown, kind: Composite, depth: number): VUdt | VArr {
		if (kind !== 'Array' && !('array' in kind)) return record(target, kind, depth);
		const store = arrayStore(target);
		if (!store || (store.elemVt === VT.Object) !== (kind !== 'Array'))
			throw new VbaRuntimeError(13);
		return vArr(
			kind === 'Array' ? store : new RecordArray(store, (item) => record(item, kind.array, depth)),
		);
	}
	return pack(value, layout, 0);
}

/** Get updates the existing objects, preserving aliases to nested fields. */
export function restore(target: unknown, result: Value): void {
	if (result.vt === VT.Array) {
		if (result.v instanceof RecordArray) result.v.restore();
		return;
	}
	if (result.vt !== VT.UserDefinedType) throw new VbaRuntimeError(13);
	const record = result.v;
	record.type.fields.forEach(({ name, vt }, i) => {
		const value = record.values[i]!;
		const current = ownField(target, name);
		if (vt === VT.Array || vt === VT.UserDefinedType) restore(current, value);
		else
			Object.defineProperty(target, name, {
				value: vt === VT.Variant ? fromVariant(value) : fromStored(value),
			});
	});
}
