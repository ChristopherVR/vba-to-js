// The names translated TypeScript uses for VBA's library and operators. The helpers export them,
// the translator writes them and the reverse translator reads them back, so this file is the one
// list of the spellings both directions agree on.
import { decodeBinding, JS_RESERVED, tsBinding } from './identifiers';
import { vbaName } from './vba-names';

/** The module specifier translated code imports the helpers from, unless an option says another. */
export const HELPERS_MODULE = 'vba-to-js/helpers';

/** The comment prefix that carries a VBA line through TypeScript verbatim (`// @vba Option Explicit`). */
export const PRAGMA = '@vba';

/**
 * Library functions whose VBA name would shadow a JavaScript global the output may need. Every
 * other library function keeps its VBA name (`Len`, `Mid$`, `Format`).
 */
export const LIBRARY_RENAMES: Readonly<Record<string, string>> = {
	Array: 'ArrayOf',
	Date: 'CurrentDate',
	Error: 'ErrorText',
	String: 'StringOf',
};

/**
 * The TypeScript name of a library function: the VBA name, except the four that clash with
 * JavaScript globals (`Array`, `Date`, `Error`, `String`). Their `$` forms keep their names.
 */
export const libraryTsName = (vba: string): string => LIBRARY_RENAMES[vba] ?? vba;

/** The VBA name of a helpers export that stands for a library function, if it is renamed. */
export const LIBRARY_OF_TS: Readonly<Record<string, string>> = Object.fromEntries(
	Object.entries(LIBRARY_RENAMES).map(([vba, ts]) => [ts, vba]),
);

/** The conversion function that coerces a value to a VBA type, as an assignment does. */
export const CONVERSION_OF_TYPE: Readonly<Record<string, string>> = {
	Boolean: 'CBool',
	Byte: 'CByte',
	Integer: 'CInt',
	Long: 'CLng',
	LongLong: 'CLngLng',
	LongPtr: 'CLngPtr',
	Single: 'CSng',
	Double: 'CDbl',
	Currency: 'CCur',
	Decimal: 'CDec',
	Date: 'CDate',
	String: 'CStr',
};

/**
 * Member names that reach JavaScript's own machinery rather than a member a VBA object has
 * (`o.constructor.constructor` is `Function`). Translated code reads and writes them only through
 * the `vbMember` and `vbSetMember` helpers, which refuse them with error 438. Compared without case.
 */
export const UNSAFE_MEMBERS: ReadonlySet<string> = new Set(
	[
		'constructor',
		'__proto__',
		'prototype',
		'__defineGetter__',
		'__defineSetter__',
		'__lookupGetter__',
		'__lookupSetter__',
		'apply',
		'bind',
		'call',
		'caller',
		'arguments',
		'hasOwnProperty',
		'isPrototypeOf',
		'propertyIsEnumerable',
		'toLocaleString',
		'toString',
		'valueOf',
	].map((n) => n.toLowerCase()),
);

/** Whether a member name must go through the guarded helpers (see {@link UNSAFE_MEMBERS}). */
export const isUnsafeMember = (name: string): boolean => UNSAFE_MEMBERS.has(name.toLowerCase());

/** The implicit conversion the translator writes for a store into a type (`asLong`). */
export const implicitConversion = (type: string): string => `as${type}`;

/** Whether a helpers name is an implicit conversion (`asLong`), which the way back drops. */
export const isImplicitConversion = (name: string): boolean =>
	/^as[A-Z]/.test(name) && name.slice(2) in CONVERSION_OF_TYPE;

/**
 * VBA operators with Variant semantics (type of the result from the operands, Null propagation,
 * overflow) as helpers. Typed operands use the native JavaScript operator instead.
 */
export const VARIANT_OPERATORS: Readonly<Record<string, string>> = {
	'+': 'vbAdd',
	'-': 'vbSub',
	'*': 'vbMul',
	'/': 'vbDiv',
	'^': 'vbPow',
	'=': 'vbEq',
	'<>': 'vbNe',
	'<': 'vbLt',
	'<=': 'vbLe',
	'>': 'vbGt',
	'>=': 'vbGe',
	And: 'vbAnd',
	Or: 'vbOr',
	Xor: 'vbXor',
	Eqv: 'Eqv',
	Imp: 'Imp',
	'&': 'Concat',
	Like: 'Like',
	'\\': 'IntDiv',
	Mod: 'Mod',
};

/** The VBA operator each Variant helper stands for. */
export const OPERATOR_OF_HELPER: Readonly<Record<string, string>> = Object.fromEntries(
	Object.entries(VARIANT_OPERATORS).map(([op, fn]) => [fn, op]),
);

/**
 * Words a VBA name may be but a TypeScript binding may not (or should not shadow): the JavaScript
 * reserved words, plus `constructor` and `host`. Such names get a `_` suffix.
 */
export const TS_RESERVED: ReadonlySet<string> = new Set([...JS_RESERVED, 'constructor', 'host']);

/**
 * A VBA name as a TypeScript identifier: reserved words get a `_` suffix, a name that is not an
 * identifier is escaped (`[a b]` becomes `$$a$20$b`, see {@link tsBinding}).
 */
export const tsIdentifier = (name: string): string =>
	TS_RESERVED.has(name) ? `${name}_` : tsBinding(name);

/**
 * The VBA name of a TypeScript identifier written by {@link tsIdentifier}: escaped names are
 * decoded and reserved-word suffixes dropped. The result is not yet safe to write; pass it to
 * {@link vbaName}.
 */
export function vbaNameOf(name: string): string {
	const decoded = decodeBinding(name);
	if (decoded !== null) return decoded;
	if (name.endsWith('_')) {
		const base = name.slice(0, -1);
		if (TS_RESERVED.has(base)) return base;
	}
	return name;
}

/** The VBA name of a TypeScript identifier or property name, as VBA text (see {@link vbaName}). */
export const vbaIdentifier = (name: string): string => vbaName(vbaNameOf(name));

/** The same for a member after a dot, where VBA keywords are names (`.End`). */
export const vbaMember = (name: string): string => vbaName(vbaNameOf(name), true);
