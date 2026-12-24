// The bounds of a For loop. Office converts the start, end and step to the type of a declared
// counter, and those of a Variant to the widest type of the three.
import {
	cmp,
	isDate,
	letAs,
	scalar,
	toBool,
	toDbl,
	vByte,
	VbaRuntimeError,
	vInt,
	VT,
	type Value,
} from 'vba-interpreter/runtime';
import type { VbaTypeName } from '../bridge/types';
import { asVariant } from './implicit';
import { session } from './session';
import { fromStored, fromVariant, toValue, type Variant } from './values';

/** The type each value counts in, narrowest first; Empty is a Byte, a String a Double. */
const COUNTED = new Map<number, number>([
	[VT.Empty, VT.Byte],
	[VT.Byte, VT.Byte],
	[VT.Boolean, VT.Integer],
	[VT.Integer, VT.Integer],
	[VT.Long, VT.Long],
	[VT.LongLong, VT.LongLong],
	[VT.Single, VT.Double],
	[VT.String, VT.Double],
	[VT.Double, VT.Double],
	[VT.Currency, VT.Currency],
	[VT.Date, VT.Date],
	[VT.Decimal, VT.Decimal],
]);
const WIDTHS = [...COUNTED.values()];

/** The type a Variant counter counts in. A Decimal start with another end counts in Dates. */
export function countedType(start: Value, end: Value, step?: Value): number {
	const [first, last, by] = [start, end, step].map((v) => {
		const vt = v ? COUNTED.get(v.vt) : VT.Byte;
		if (vt === undefined) throw new VbaRuntimeError(v?.vt === VT.Null ? 94 : 13);
		return vt;
	}) as [number, number, number];
	const wider = (a: number, b: number): number =>
		WIDTHS.lastIndexOf(a) >= WIDTHS.lastIndexOf(b) ? a : b;
	return wider(first === VT.Decimal && last !== VT.Decimal ? VT.Date : wider(first, last), by);
}

/** The storage type of a declared counter. */
export const counterVt = (type: VbaTypeName): number =>
	type === 'LongPtr' ? VT.LongLong : VT[type];

/**
 * A bound of a For loop, for JavaScript to compare. For a counter of a declared `type` it is
 * converted to that; for a Variant one Empty is 0, a String its number, and Null raises 94.
 */
export function loopBound(value: Variant, type?: VbaTypeName): Variant {
	const v = scalar(toValue(value));
	if (type) return fromStored(letAs(counterVt(type), v, session()));
	if (v.vt === VT.Null) throw new VbaRuntimeError(94);
	if (v.vt === VT.Empty) return 0;
	return v.vt === VT.String ? toDbl(v, session()) : value;
}

/** A bound in the type a Variant counts in. Text is a date only when it reads as one: "1" does not. */
export function countAs(vt: number, v: Value): Value {
	const s = session();
	if (vt === VT.Date && v.vt === VT.String && !toBool(isDate(v, s), s))
		throw new VbaRuntimeError(13);
	return letAs(vt, v, s);
}

/** The bounds of a loop whose counter is a Variant, in the one type it counts in. */
export function forBounds(
	first: Variant,
	last: Variant,
	step?: Variant,
): {
	readonly first: Variant;
	readonly last: Variant;
	readonly step: Variant;
	readonly up: boolean;
} {
	const s = session();
	const by = arguments.length < 3 ? undefined : scalar(toValue(step));
	// An object given for the start is read here, after the other bounds.
	const [start, end] = [scalar(toValue(asVariant(first))), scalar(toValue(last))];
	const vt = countedType(start, end, by);
	const counted = (v: Value): Variant => fromVariant(countAs(vt, v));
	const delta = letAs(vt, by ?? vInt(1), s);
	return {
		first: counted(start),
		last: counted(end),
		step: fromVariant(delta),
		up: (cmp(delta, vByte(0), 0, true, s) ?? 0) >= 0,
	};
}
