// The names translated TypeScript uses for VBA's library and operators. The helpers export them,
// the translator writes them and the reverse translator reads them back, so this file is the one
// list of the spellings both directions agree on.
import { tsName, vbaNameOf } from './identifiers';
import { vbaName } from './vba-names';

/** The module specifier translated code imports the helpers from, unless an option says another. */
export const HELPERS_MODULE = 'vba-to-js/helpers';

/** The comment prefix that carries a VBA line through TypeScript verbatim (`// @vba Option Explicit`). */
export const PRAGMA = '@vba';

/** Marks a line that conditional compilation leaves out (`// @vba:off Dim h As Long`). */
export const INACTIVE = '@vba:off';

/** A reserved static class field for VBA project visibility, which TypeScript cannot declare. */
export const FRIEND_METADATA = '@vba:friend';

/** Names of late-bound class members chosen by VB_UserMemId. */
export const DEFAULT_GET = '@vba:defaultGet';
export const DEFAULT_LET = '@vba:defaultLet';
export const DEFAULT_SET = '@vba:defaultSet';
export const NEW_ENUM = '@vba:newEnum';
export const INTERFACE_MEMBERS = '@vba:interfaceMembers';
/** The field that counts an instance's references, in a project with a Class_Terminate. */
export const OWNED_FIELDS = '@vba:owned';
/** The field that connects the `WithEvents` variables that code outside the class can assign. */
export const WATCHED_FIELDS = '@vba:events';
/** Marks the class of a module's `exact` members, which JavaScript callers use. */
export const EXACT_MEMBERS = '@vba:exact';
/** Indexed property methods and ByRef positions, keyed by lower-case member name. */
export const DISPATCH_PREFIX = '@vba:dispatch:';
/** The parameters of a Sub that has none, in place of the empty list of a function. */
export const NO_RESULT = '!';
/** The parameters of a public variable that late-bound code calls or gives arguments. */
export const FIELD_MEMBER = '=';
/**
 * How late-bound code stores into the members it names, `total=field:3,rate=let:5,owner=set`: a
 * variable of type Long, a Property Let that takes a Double and one with a Property Set only. The
 * type is left out where a Variant or an object goes.
 */
export const STORED_MEMBERS = '@vba:stored';
export const STORED_FIELD = 'field:';
/** A variable of an object type: a Let stores into the default member of what it holds. */
export const STORED_OBJECT = 'field:9';

/**
 * The numeric types of a class's members that late-bound code reads, `count=2,rate=6`: a JavaScript
 * number does not know them.
 */
export const RESULT_TYPES = '@vba:results';

/**
 * The classes late-bound code may store into a member or give a parameter whose declared type is a
 * class, `() => ({ owner: [Person], 'hire:0': [Person] })`: the class and those that implement it.
 */
export const MEMBER_CLASSES = '@vba:classes';

/** The Public variables of an interface that are written as properties, as they were declared. */
export const PUBLIC_FIELDS = '@vba:fields';

/** Read-only compatibility with older translated files. */
export const FRIEND_MARKER = '@vba-friend';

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

/** The names of {@link UNSAFE_MEMBERS}, as JavaScript spells them. */
const MACHINERY_LIST: readonly string[] = [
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
];

const MACHINERY_SPELLINGS: ReadonlySet<string> = new Set(MACHINERY_LIST);

/**
 * Member names that reach JavaScript's own machinery rather than a member a VBA object has
 * (`o.constructor.constructor` is `Function`), lower-case. Translated code reaches them only
 * through the `vbMember`, `vbSetMember` and `vbCall` helpers, which never return JavaScript's own
 * (error 438) and answer only for a member the object or its class defines.
 */
export const UNSAFE_MEMBERS: ReadonlySet<string> = new Set(
	MACHINERY_LIST.map((n) => n.toLowerCase()),
);

/**
 * Whether a member name must go through the guarded helpers (see {@link UNSAFE_MEMBERS}), without
 * case: what the helpers ask of a name they look up the way VBA does.
 */
export const isUnsafeMember = (name: string): boolean => UNSAFE_MEMBERS.has(name.toLowerCase());

/**
 * Whether `obj.name`, written as it is, reaches JavaScript's own machinery: one of
 * {@link UNSAFE_MEMBERS} spelled exactly (`.Constructor` reaches nothing). The translator writes
 * such a member only through `vbMember`, `vbSetMember` or `vbCall`, and the printer refuses it.
 */
export const isJsMachinery = (name: string): boolean =>
	isUnsafeMember(name) && MACHINERY_SPELLINGS.has(name);

/** The implicit conversion the translator writes for a store into a type (`asLong`). */
export const implicitConversion = (type: string): string => `as${type}`;

/**
 * The implicit read of an object stored by Let into a Variant (`asVariant`): its default member.
 * VBA writes nothing for it, so the way back drops it like the other implicit conversions.
 */
export const LET_VARIANT = implicitConversion('Variant');

/** Whether a helpers name is an implicit conversion (`asLong`), which the way back drops. */
export const isImplicitConversion = (name: string): boolean =>
	name === LET_VARIANT ||
	name === 'optionalValue' ||
	(/^as[A-Z]/.test(name) && name.slice(2) in CONVERSION_OF_TYPE);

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
	Is: 'vbIs',
	'\\': 'IntDiv',
	Mod: 'Mod',
};

/** The VBA operator each Variant helper stands for. */
export const OPERATOR_OF_HELPER: Readonly<Record<string, string>> = Object.fromEntries(
	Object.entries(VARIANT_OPERATORS).map(([op, fn]) => [fn, op]),
);

/**
 * A VBA name as a TypeScript identifier, one to one (see {@link tsName}): plain names as they are,
 * a reserved stem with one more `_` (`class_`), anything else escaped (`[a b]` is `$$a$20$b`).
 */
export const tsIdentifier = (name: string): string => tsName(name);

/** The VBA name of a TypeScript identifier, as VBA text (see {@link vbaName}). */
export const vbaIdentifier = (name: string): string => vbaName(vbaNameOf(name).name);

/**
 * The same for a member after a dot, where VBA keywords are names (`.End`). A member name the
 * translator did not write with {@link tsName} (a field `$$x` of a host object) is kept as it is.
 */
export function vbaMember(name: string): string {
	const decoded = vbaNameOf(name);
	return vbaName(decoded.canonical ? decoded.name : name, true);
}

/** Whether `name` is an identifier the translator writes for a VBA name (see {@link vbaNameOf}). */
export const isCanonicalName = (name: string): boolean => vbaNameOf(name).canonical;
/** A directive prologue string retained by TypeScript when comments are erased. */
export const MODULE_METADATA = '@vba:module:';
/** A Static procedure gives every local persistent storage. */
export const STATIC_PROCEDURE = '@vba:static';
/** A setter whose kind its parameter's type does not tell (see `setterKind`). */
export const SETTER_KIND = '@vba:setter:';
/** A lexical alias for a local that shares a name with a module binding. */
export const SHADOW_LOCAL = '@vba:shadow:';

/**
 * Whether a `set X(value)` accessor is a Property Set or a Property Let when it does not say: a
 * setter of an object is a Set.
 */
export const setterKind = (takesObject: boolean): 'let' | 'set' => (takesObject ? 'set' : 'let');
