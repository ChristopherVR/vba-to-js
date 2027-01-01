// Implicit conversions: what VBA does to a value stored into a variable or passed to a parameter
// of a declared type (Let coercion). They are the functions `CLng`, `CStr`, ... for all but error values, and
// `asVariant` reads an object stored by Let through its default member; the translator writes
// these names so that the way back (TypeScript to VBA) can tell a conversion VBA did implicitly,
// which it drops, from one the program wrote.
import {
	fixLen,
	fixedInit,
	letAs,
	noMember,
	toDbl,
	VbaRuntimeError,
	VT,
} from 'vba-interpreter/runtime';
import { validFixedStringWidth } from '../bridge/fixed-string';
import { copyArray } from './arrays';
import { outgoing } from './boundary';
import { objectRef } from './counted';
import { isForm } from './form-registry';
import { DECLARED, LOCATION, ref, refTo, type Located, type Ref, type Single } from './types';
import { hostReference } from './lifetime';
import { find } from './lookup';
import { VariantMath } from './library-adapter';
import { CBool, CByte, CDate, CInt, CLng, CSng, CStr } from './library-text';
import { session } from './session';
import { setReference } from './object-checks';
import { vbCall } from './statements';
import { fromStored, readDefault, toValue, type Variant, type VbDate } from './values';

/** A conversion for a store: an error value, which the functions take, has no other type there. */
function stored<R>(convert: (value: Variant) => R): (value: Variant) => R {
	return (value) => {
		if (typeof value === 'object' && value !== null && toValue(value).vt === VT.Error)
			throw new VbaRuntimeError(13);
		return convert(value);
	};
}

/** A value stored into a `Boolean`. */
export const asBoolean = stored(CBool);
/** A value stored into a `Byte`. */
export const asByte = stored(CByte);
/** A value stored into a `Integer`. */
export const asInteger = stored(CInt);
/** A value stored into a `Long`. */
export const asLong = stored(CLng);
/** A value stored into a `LongLong`. */
export const asLongLong = stored(VariantMath.CLngLng);
/** A value stored into a `LongPtr`. */
export const asLongPtr = stored(VariantMath.CLngPtr);
/** A value stored into a `Single`. */
export function asSingle(value: Variant): Single {
	const { vt, v } = toValue(value) as { vt: number; v: unknown };
	if (vt === VT.Error) throw new VbaRuntimeError(13);
	if (vt !== VT.Double || !Number.isFinite(v)) return CSng(value);
	// A Double that rounds to the largest Single is in range.
	const single = Math.fround(v as number);
	if (!Number.isFinite(single)) throw new VbaRuntimeError(6);
	return single;
}
/** A value stored into a `Double`. */
export function asDouble(value: Variant): number {
	const s = session();
	return toDbl(letAs(VT.Double, toValue(value), s), s);
}
/** A value stored into a `Currency`. */
export const asCurrency = stored(VariantMath.CCur);
/** A value stored into a `Decimal`. */
export const asDecimal = stored(VariantMath.CDec);
/** A value stored into a `Date`; a number of a declared type out of range raises 6, not 13. */
export const asDate = (value: Variant, typed?: 'typed'): VbDate =>
	typed ? (fromStored(letAs(VT.Date, toValue(value), session(), true)) as VbDate) : CDate(value);
/** A value stored into a `String`. */
export const asString = stored(CStr);

/** String * n starts with n NULs, whereas a store pads a short value with spaces. */
export function fixedString(width: number): string {
	if (!validFixedStringWidth(width)) throw new VbaRuntimeError(5);
	return fixedInit(width);
}

export function asFixedString(value: Variant, width: number): string {
	if (!validFixedStringWidth(width)) throw new VbaRuntimeError(5);
	return fixLen(asString(value), width);
}

/** A ByRef String sees the fixed-width storage even in a procedure declared with plain String. */
export function fixedStringRef(place: Ref<string>, width: number): Located<string> {
	return {
		[LOCATION]: { ref: place },
		[DECLARED]: VT.String,
		get value() {
			return place.value;
		},
		set value(value: string) {
			place.value = asFixedString(value, width);
		},
	};
}

/**
 * A value stored by Let into a Variant (`x = obj`, `a(i) = obj`, `F = obj`): an object is read
 * through its default member, once, as VBA does; error 91 for Nothing and 438 for an object
 * without a default member. Any other value is stored as it is. `member` names the default
 * member when the translator knows the object's class (`''` when the class has none); otherwise
 * the object's own `_Default`, `Value` or `Item` is read. Members are looked up as `vbMember`
 * looks them up, so JavaScript's own machinery is never read.
 */
export function asVariant(value: Variant, member?: string): Variant {
	const v = toValue(value);
	if (v.vt !== 9) return value;
	if (v.v === null) throw new VbaRuntimeError(91);
	if (member === undefined) return readDefault(value as object);
	return member === '' ? noMember('') : vbCall(value, member);
}

/** A bare assignment in plain Basic preserves object identity, including in a Variant.
 * An explicit Let to a Variant still reads an object's default property once. */
export function basicValue(
	value: Variant,
	mode: 'object' | 'variant' | 'let',
	member?: string,
): Variant {
	if (mode === 'object') return setReference(value);
	return copyArray(mode === 'let' ? asVariant(value, member) : value);
}

/** An undeclared Basic name can be a host member. If absent, the procedure owns its cell. */
export function basicLocal(host: object, name: string): Ref<Variant> {
	// A control that only reads is stored to through its default member.
	const key = find(host, [name], 'set') ?? (isForm(host) ? find(host, [name]) : undefined);
	if (key === undefined) return objectRef<Variant>(undefined);
	const cell = refTo(
		() => Reflect.get(host, key),
		(value) => {
			if (!Reflect.set(host, key, hostReference(host, hostValue(host, value))))
				throw new VbaRuntimeError(451);
		},
	);
	hostMembers.set(cell, [host, key]);
	return cell;
}

/** What the host object gets; a form passes a value on to its own object, exact where asked for. */
export const hostValue = (host: object, value: Variant): Variant =>
	isForm(host) ? value : outgoing(host, toValue(value), value);

/** The object and the member each cell of {@link basicLocal} stands for, unless it is a local. */
export const hostMembers = new WeakMap<object, readonly [host: object, key: string]>();

/** Such a name as a ByRef argument: a member of the object is passed by value, as any property. */
export const basicRef = (cell: Ref<Variant>): Ref<Variant> =>
	hostMembers.has(cell) ? ref(cell.value) : cell;
