// How a lowered expression is held in JavaScript. Lowering keeps typed scalars raw where the
// declared type allows it (that is the compiler's main speed-up over the interpreter) and falls
// back to runtime `Value`s otherwise; arrays declared as arrays are held as the runtime's
// `VbaArray` itself.
import type { StaticType } from 'vba-interpreter/semantic';
import type { JsExpr } from '../ir/nodes';

/** String storage needs the runtime's full value for odd byte counts. Only complete
 * strings constructed directly by the compiler (literals, raw concatenation) stay raw. */
const RAW = new Set([2, 3, 5, 11]);

export type Repr =
	/** A JS number (Integer 2, Long 3, Double 5), string (8) or boolean (11). */
	| { readonly kind: 'raw'; readonly vt: 2 | 3 | 5 | 8 | 11 }
	/** A runtime Value; `vt` is the declared storage VT (12 Variant, 9 object, 36 UDT, a scalar). */
	| { readonly kind: 'value'; readonly vt: number }
	/** A `VbaArray` (a variable declared as an array); `elemVt` its element storage VT. */
	| { readonly kind: 'array'; readonly elemVt: number };

export interface Lowered {
	readonly expr: JsExpr;
	readonly repr: Repr;
	/** The static type the semantic layer gave the expression (for strict and typed-compare flags). */
	readonly type: StaticType;
	/** Known never to be an object, so reading its simple value needs no default member. */
	readonly simple?: true;
	/** A Double narrowed to a Single, which is stored before its range is checked. */
	readonly narrowed?: true;
}

export const VALUE: Repr = { kind: 'value', vt: 12 };

/** The storage VT of a static type (12 for Variant and arrays held in Variants). */
export function storageVtOf(t: StaticType): number {
	switch (t.kind) {
		case 'scalar':
			return t.vt;
		case 'object':
			return 9;
		case 'udt':
			return 36;
		default:
			return 12;
	}
}

/** The representation a variable of type `t` is stored in. */
export function reprOf(t: StaticType): Repr {
	if (t.kind === 'scalar' && RAW.has(t.vt) && t.fixedLength === null) {
		return { kind: 'raw', vt: t.vt as 2 | 3 | 5 | 8 | 11 };
	}
	if (t.kind === 'array') return { kind: 'array', elemVt: storageVtOf(t.element) };
	return { kind: 'value', vt: storageVtOf(t) };
}

/** The representation a parameter or function result travels in (arrays as Values). */
export function boundaryReprOf(t: StaticType): Repr {
	const r = reprOf(t);
	return r.kind === 'array' ? { kind: 'value', vt: 8192 } : r;
}

export const isRaw = (r: Repr): r is Extract<Repr, { kind: 'raw' }> => r.kind === 'raw';
export const isIntRaw = (r: Repr): boolean => r.kind === 'raw' && (r.vt === 2 || r.vt === 3);
export const isNumRaw = (r: Repr): boolean =>
	r.kind === 'raw' && (r.vt === 2 || r.vt === 3 || r.vt === 5);
