// Implicit conversions: what VBA does to a value stored into a variable or passed to a parameter
// of a declared type (Let coercion). They are the same functions as `CLng`, `CStr`, ...; the
// translator writes these names so that the way back (TypeScript to VBA) can tell a conversion
// VBA did implicitly, which it drops, from one the program wrote.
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
