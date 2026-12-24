// Conversions between representations, emitted as IR. Each conversion is the code form of a
// runtime Let-coercion, so a raw fast path and the generic path agree.
import type { StaticType } from 'vba-interpreter/semantic';
import { bin, lit, rtCall } from '../ir/build';
import type { JsExpr } from '../ir/nodes';
import type { Lowered, Repr } from './repr';

const BOX: Readonly<Record<number, string>> = {
	2: 'vInt',
	3: 'vLng',
	5: 'vDbl',
	8: 'vStr',
	11: 'vBool',
};
const UNBOX: Readonly<Record<number, string>> = {
	2: 'toInt',
	3: 'toLng',
	5: 'toDbl',
	8: 'toStr',
	11: 'toBool',
};

export class Coercer {
	/** Any lowered value as a runtime Value. */
	toValue(l: Lowered): JsExpr {
		switch (l.repr.kind) {
			case 'raw':
				return rtCall(BOX[l.repr.vt] as string, l.expr);
			case 'array':
				return rtCall('vArr', l.expr);
			default:
				return l.expr;
		}
	}

	/** A lowered value converted to the raw form of `vt` (2, 3, 5, 8 or 11). */
	toRaw(l: Lowered, vt: number): JsExpr {
		const from = l.repr;
		if (from.kind !== 'raw') return rtCall(UNBOX[vt] as string, this.toValue(l));
		if (from.vt === vt) return l.expr;
		const e = l.expr;
		const numeric = (t: number): boolean => t === 2 || t === 3 || t === 5;
		if (numeric(from.vt) && numeric(vt)) {
			if (vt === 5) return e;
			if (from.vt === 5) return rtCall(vt === 3 ? 'dToLng' : 'dToInt', e);
			return vt === 2 ? rtCall('ckInt', e) : e;
		}
		if (from.vt === 11 && numeric(vt)) return rtCall('boolNum', e);
		if (numeric(from.vt) && vt === 11) return bin('!==', e, lit(0));
		if (vt === 8) {
			if (from.vt === 11) return rtCall('boolStr', e);
			if (from.vt === 5) return rtCall('numStr', e);
			return bin('+', lit(''), e);
		}
		return rtCall(UNBOX[vt] as string, this.toValue(l));
	}

	/**
	 * A lowered value Let-coerced into storage of representation `to`. `copy` is false when the
	 * store is the runtime's (a `Ref` setter, an element, a field): runtime stores copy arrays and
	 * UDTs themselves, so only a store into a JS slot copies here.
	 */
	toRepr(l: Lowered, to: Repr, copy = true): JsExpr {
		switch (to.kind) {
			case 'raw':
				// Let stores Currency directly from the scaled integer. The library
				// conversion VBA.CDbl deliberately rounds the integer first.
				if (to.vt === 5 && l.repr.kind === 'value' && (l.repr.vt === 6 || l.repr.vt === 12))
					return rtCall('toDbl', rtCall('letAs', lit(5), l.expr));
				return this.toRaw(l, to.vt);
			case 'array':
				return rtCall('assignArr', lit(to.elemVt), this.toValue(l));
			default:
				return this.toStoredValue(l, to.vt, copy);
		}
	}

	/** A Value Let-coerced to a declared storage VT (12 keeps the value; `copy` copies arrays and UDTs). */
	toStoredValue(l: Lowered, vt: number, copy = true): JsExpr {
		const v = this.toValue(l);
		if (vt === 12 || vt === 8192 || vt === 36)
			return l.repr.kind === 'raw' || !copy ? v : rtCall('copy', v);
		if (l.repr.kind === 'raw' && l.repr.vt === vt) return v;
		// A number out of the Date range raises 6 from a typed source, 13 from a Variant.
		if (vt === 4) return l.narrowed ? v : rtCall('letSng', v);
		if (vt === 7 && isNumeric(l.type)) return rtCall('letAs', lit(vt), v, lit(true));
		return rtCall('letAs', lit(vt), v);
	}

	/** The truth of a condition (If, While, Until). */
	toCondition(l: Lowered): JsExpr {
		if (l.repr.kind === 'raw') {
			if (l.repr.vt === 11) return l.expr;
			if (l.repr.vt !== 8) return bin('!==', l.expr, lit(0));
		}
		return rtCall('cond', this.toValue(l));
	}
}

/** A declared type whose value out of a Date's range raises 6; a Variant's or a String's raises 13. */
export const isNumeric = (t: StaticType): boolean => t.kind === 'scalar' && t.name !== 'String';
