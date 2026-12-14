// Implicit conversions: what VBA does to a value stored into a variable or passed to a parameter
// of a declared type (Let coercion). They are the same functions as `CLng`, `CStr`, ..., and
// `asVariant` reads an object stored by Let through its default member; the translator writes
// these names so that the way back (TypeScript to VBA) can tell a conversion VBA did implicitly,
// which it drops, from one the program wrote.
import { fixLen, fixedInit, noMember, VbaRuntimeError } from 'vba-interpreter/runtime';
import { validFixedStringWidth } from '../bridge/fixed-string';
import type { Ref } from './types';
import {
	CBool,
	CByte,
	CCur,
	CDate,
	CDbl,
	CDec,
	CInt,
	CLng,
	CLngLng,
	CLngPtr,
	CSng,
	CStr,
} from './library-text';
import { vbCall } from './statements';
import { readDefault, toValue, type Variant } from './values';

/** A value stored into a `Boolean`. */
export const asBoolean = CBool;
/** A value stored into a `Byte`. */
export const asByte = CByte;
/** A value stored into a `Integer`. */
export const asInteger = CInt;
/** A value stored into a `Long`. */
export const asLong = CLng;
/** A value stored into a `LongLong`. */
export const asLongLong = CLngLng;
/** A value stored into a `LongPtr`. */
export const asLongPtr = CLngPtr;
/** A value stored into a `Single`. */
export const asSingle = CSng;
/** A value stored into a `Double`. */
export const asDouble = CDbl;
/** A value stored into a `Currency`. */
export const asCurrency = CCur;
/** A value stored into a `Decimal`. */
export const asDecimal = CDec;
/** A value stored into a `Date`. */
export const asDate = CDate;
/** A value stored into a `String`. */
export const asString = CStr;

/** String * n starts with n NULs, whereas a store pads a short value with spaces. */
export function fixedString(width: number): string {
	if (!validFixedStringWidth(width)) throw new VbaRuntimeError(5);
	return fixedInit(width);
}

export function asFixedString(value: Variant, width: number): string {
	if (!validFixedStringWidth(width)) throw new VbaRuntimeError(5);
	return fixLen(CStr(value), width);
}

/** A ByRef String sees the fixed-width storage even in a procedure declared with plain String. */
export function fixedStringRef(place: Ref<string>, width: number): Ref<string> {
	return {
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

/** A Set from a Variant accepts an object or Nothing and keeps the original reference. */
export function setReference<T>(value: T): T {
	if (toValue(value).vt !== 9) throw new VbaRuntimeError(424);
	return value;
}
