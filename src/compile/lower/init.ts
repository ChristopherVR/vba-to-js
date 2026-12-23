// Initial values ([MS-VBAL] 5.2.3.1.3): what a variable holds before its first assignment, in the
// representation lowering stores it in: 0, "" and False raw; Empty, Nothing, typed zeros and
// fixed-length strings as Values; arrays allocated with their declared bounds; UDTs as fresh
// values of their type.
import type { ArrayBound } from 'vba-interpreter/lang';
import type { StaticType, UdtSymbol } from 'vba-interpreter/semantic';
import { array, lit, rt, rtCall } from '../ir/build';
import type { JsExpr } from '../ir/nodes';
import { holdsObjects } from './analysis';
import { checkedClass } from './checked-class';
import { LowerError } from './errors';
import type { Lowering } from './lowering';
import { reprOf, storageVtOf } from './repr';

export class InitialValues {
	constructor(private readonly L: Lowering) {}

	/**
	 * The initial value of a variable of type `t` with bounds `bounds` (null: not an array). The
	 * variable owns what it holds: `$.arr` makes an array it owns, a record is held here.
	 */
	of(t: StaticType, bounds: readonly ArrayBound[] | null): JsExpr {
		if (t.kind === 'array') return this.array(t.element, bounds);
		const r = reprOf(t);
		if (r.kind === 'raw') {
			if (r.vt === 8) return lit('');
			if (r.vt === 11) return lit(false);
			return lit(0);
		}
		const value = this.scalarValue(t);
		return t.kind === 'udt' && this.L.ctx.program.lifetimes && holdsObjects(t)
			? rtCall('hd', value)
			: value;
	}

	/** The initial Value of a non-array type. */
	scalarValue(t: StaticType): JsExpr {
		switch (t.kind) {
			case 'variant':
				return rt('E');
			case 'object':
				return rt('NOTHING');
			case 'udt':
				return rtCall('newUdt', this.udt(t.udt));
			case 'array':
				return rtCall('vArr', this.array(t.element, null));
			case 'scalar':
				if (t.fixedLength) {
					return rtCall('nuls', this.L.raw(t.fixedLength, 3));
				}
				if (t.vt === 2 || t.vt === 3 || t.vt === 5) return rtCall(BOX[t.vt] as string, lit(0));
				if (t.vt === 8) return rt('NS');
				if (t.vt === 11) return rt('FALSE');
				return rtCall('letAs', lit(t.vt), rt('E'));
		}
	}

	/** `$.arr(elemVt, bounds | null, fixed, element?)`. */
	array(element: StaticType, bounds: readonly ArrayBound[] | null): JsExpr {
		const elemVt = storageVtOf(element);
		const flat = this.bounds(bounds);
		const fixed = lit(bounds !== null && bounds.length > 0);
		return rtCall('arr', lit(elemVt), flat, fixed, ...this.element(element));
	}

	/** `[lo1, hi1, ...]`, or null for a dynamic array. */
	bounds(bounds: readonly ArrayBound[] | null): JsExpr {
		if (!bounds?.length) return lit(null);
		const base = this.L.ctx.module.options.base;
		return array(
			bounds.flatMap((b) => [b.lower ? this.L.raw(b.lower, 3) : lit(base), this.L.raw(b.upper, 3)]),
		);
	}

	/**
	 * What the element VT does not say of an array's elements: the type of a record, the width of a
	 * string, the class an object has to be of.
	 */
	element(t: StaticType): JsExpr[] {
		const className = checkedClass(t);
		if (className !== null) return [lit(className)];
		if (t.kind === 'udt') return [this.udt(t.udt)];
		return t.kind === 'scalar' && t.fixedLength ? [this.L.raw(t.fixedLength, 3)] : [];
	}

	private udt(symbol: UdtSymbol): JsExpr {
		const id = this.L.ctx.program.udts.get(symbol);
		if (!id) throw new LowerError(`Unknown user-defined type ${symbol.name}`, null);
		return id;
	}
}

const BOX: Readonly<Record<number, string>> = { 2: 'vInt', 3: 'vLng', 5: 'vDbl' };
