// The runtime's C* conversion functions (`cDate`, `cLng`, ...) by runtime name. They take a
// `typed` flag after the environment: true when the argument is a literal or declared non-Variant,
// which changes only the range error (CDate(3000000) raises 6, from a Variant 13).
export const TYPED_CONVERSIONS: ReadonlySet<string> = new Set([
	'cBool',
	'cByte',
	'cCur',
	'cDate',
	'cDbl',
	'cDec',
	'cInt',
	'cLng',
	'cLngLng',
	'cLngPtr',
	'cSng',
	'cStr',
]);
