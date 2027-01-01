// The VBA types the reverse translator knows: a VBA type name, whether it is an array and how
// many dimensions, whether it is a class (its values are stored with `Set`), whether a parameter of
// it is ByRef, and what the substitutes know of what it holds.
import type * as B from '@babel/types';

export interface Field {
	/** Null when nothing tells what the field holds. */
	readonly type: VbaType | null;
	/** Whether the field may be left out. */
	readonly optional: boolean;
	/** Whether it holds a text, a number or a boolean, where it is there. */
	readonly plain?: boolean;
}

export interface Shape {
	/** A field by name; undefined for a name the shape does not tell. */
	field(name: string): Field | undefined;
	/** The names of the fields that are known. */
	readonly names: readonly string[];
	/** What every key gives (a Record, a Map, an index signature). */
	readonly item?: () => VbaType | null;
	/** Whether the items are numbers, where they are there. */
	readonly hasNumbers?: () => boolean;
	/** Whether the items are texts, numbers and booleans, where they are there. */
	readonly isPlain?: () => boolean;
	/** What the keys of a Map or the values of a Set are. */
	readonly key?: () => VbaType | null;
}

/** What a Dictionary stands for: a `Map`, a `Set` or an object with string keys. */
export type DictKind = 'map' | 'set' | 'record';

/** A VBA type as the reverse translator tracks it. */
export interface VbaType {
	/** `Long`, `String`, `Variant`, `Object`, a class, a user-defined type or an enum. */
	readonly name: string;
	readonly fixedStringWidth?: number | string;
	readonly declarationStyle?: 'suffix' | 'default';
	/** A `NullableString`, which starts as the null string rather than "". */
	readonly nullText?: boolean;
	/** An array that may be null or undefined, so a store has to ask whether it is Nothing. */
	readonly nullable?: boolean;
	/** The class of an object declared As Object, as one of a class that extends it may be there. */
	readonly base?: string;
	/** Whether it is an array of `name` (`Dim a() As Long`). */
	readonly array: boolean;
	/** The rank of an array (`T[][]` is 2), 0 when not an array. */
	readonly rank: number;
	/** Whether a value of the type is an object reference (assigned with `Set`). */
	readonly object: boolean;
	/** Whether the TypeScript type was `Ref<T>`: a ByRef parameter or a reference cell. */
	readonly ref: boolean;
	/** A parameter that is ByRef although the procedure never writes it (`ByRef<T>`). */
	readonly byRef?: boolean;
	/** A module variable declared `WithEvents` (`WithEvents<T>`). */
	readonly withEvents?: boolean;
	/** A Scripting.Dictionary standing for a Map, Set or object. */
	readonly dict?: DictKind;
	/** What a Dictionary or a tuple holds, as far as it is known. */
	readonly shape?: Shape;
	/** A TypeScript array held in a Variant (`Array(...)`), with its items' type when known. */
	readonly list?: VbaType;
	/** A BigInt: a Decimal in a Variant. */
	readonly big?: boolean;
	/** A promise of the support module. */
	readonly promise?: boolean;
	/** What a promise was rejected with, or an Error held as a value: its message. */
	readonly error?: boolean;
	/** A symbol: a text no other value has. */
	readonly symbol?: boolean;
	/** What fetch answers: the request object. */
	readonly response?: boolean;
	/** What JSON.parse gave, or a part of it: a Dictionary, an array or a value. */
	readonly json?: boolean;
	/** A VBScript.RegExp, with its flags and group names when they are known. */
	readonly regex?: PatternFacts;
	/** What a regular expression matched, an array of the text and its groups. */
	readonly match?: PatternFacts;
	/** A value that TypeScript may have as undefined, which only a Variant can hold. */
	readonly missing?: boolean;
	/** An object that TypeScript has as undefined, and never as null, where VBA has Nothing. */
	readonly undef?: boolean;
	/** A Variant that holds no object and no array: `string | number | undefined`. */
	readonly plain?: boolean;
	/** A Variant that may be null, which is Nothing: VBA compares it with no text or number. */
	readonly nul?: boolean;
	/** A Variant whose text "5" is no number 5, as VBA has it: `string | number`. */
	readonly mixed?: boolean;
	/** A number that may be NaN, which is Null, or Infinity, which is the largest Double. */
	readonly nan?: boolean;
	/** A function value: an object whose `Apply` method calls the function. */
	readonly callable?: boolean;
	/** What calling the function gives. */
	readonly returns?: () => VbaType | null;
	/** What each argument of the function is, where its type says so. */
	readonly takes?: Takes;
	/** The type arguments of an object of a generic class: `Store<State>`. */
	readonly args?: readonly B.TSType[];
	/** A value the host gives. */
	readonly foreign?: boolean;
}

/** The type of an argument by its place. */
export type Takes = (at: number) => VbaType | null;

export interface PatternFacts {
	readonly flags?: string;
	/** The name of each group, null for one without. */
	readonly groups?: readonly (string | null)[];
	/** The numbers of the groups that may have no part in a match, when the pattern is known. */
	readonly loose?: readonly number[];
	/** Of a match: a Dictionary that has its position too, not an array. */
	readonly place?: boolean;
}

export const VARIANT: VbaType = {
	name: 'Variant',
	array: false,
	rank: 0,
	object: false,
	ref: false,
};

export const scalar = (name: string, object = false): VbaType => ({ ...VARIANT, name, object });

/** A value type by its VBA name (`Long`, `String`). */
export const typeNamed = (name: string): VbaType => scalar(name);

/** A number that may be NaN. */
export const NOT_NUMBER: VbaType = { ...VARIANT, nan: true };

/** A Dictionary-backed type. */
export const dictType = (dict: DictKind): VbaType => ({ ...scalar('Object', true), dict });

/** A BigInt. */
export const BIGINT: VbaType = { ...VARIANT, big: true };

/** What JSON.parse gives. */
export const JSON_VALUE: VbaType = { ...VARIANT, json: true };

/** A promise. */
export const PROMISE: VbaType = { ...scalar('Object', true), promise: true };

/** An Error held as a value. */
export const ERROR_VALUE: VbaType = { ...VARIANT, error: true };

export const regexType = (regex: PatternFacts = {}): VbaType => ({
	...scalar('Object', true),
	regex,
});

/** What a group matched: undefined when it had no part in the match. */
export const MISSING_STRING: VbaType = { ...scalar('String'), missing: true };

/** A match of `regex`: an array of its text and groups, or a Dictionary with its place besides. */
export const matchType = (match: PatternFacts, place = false): VbaType =>
	place ? { ...VARIANT, match: { ...match, place } } : { ...VARIANT, list: MISSING_STRING, match };

/** A function value. */
export const CALLABLE: VbaType = { ...scalar('Object', true), callable: true };

/** A TypeScript array held in a Variant, with the type of its items. */
export const listType = (item: VbaType = VARIANT): VbaType => ({ ...VARIANT, list: kept(item) });

/** A type as a list or an object literal holds it: Empty, not Nothing, where it is undefined. */
export const kept = (t: VbaType): VbaType =>
	t.undef && t.object && !t.list ? { ...t, missing: true } : t;

export function arrayElement(type: VbaType | null): VbaType | null {
	if (!type) return null;
	if (type.list) return type.list;
	if (type.json) return type;
	if (!type.array) return null;
	return { ...type, array: type.rank > 1, rank: type.rank - 1 };
}

/** What a generic interface or alias was written as, for `Box<number>`. */
export interface Generic {
	readonly names: readonly string[];
	readonly type: B.TSType;
}

/** What a name stands for, as far as the types go. */
export interface TypeNames {
	/** Whether `name` is a class of the program (or a host class such as `Range`). */
	isClass(name: string): boolean;
	/** Whether `name` is a user-defined type or an enum of the program. */
	isRecordOrEnum(name: string): boolean;
	/** Whether other classes of the program extend the class `name`. */
	isBase?(name: string): boolean;
	/** Whether `name` is an enum of strings (its members are String constants). */
	constantEnum?(name: string): VbaType | null;
	/** The type a type alias stands for, when it is not a class or record name. */
	alias?(name: string): B.TSType | null;
	/** The class of a library an alias of `VbObject` stands for (`DAO.Recordset`). */
	libraryClass?(name: string): string | null;
	/** An interface or alias with type parameters, as it was written. */
	generic?(name: string): Generic | null;
	/** Whether a class of the program implements the interface of fields `name`. */
	isImplemented?(name: string): boolean;
}

/** The `As` clause of a type (` As Long`), without the array parentheses. */
export function asClause(t: VbaType): string {
	if (t.missing && !t.list && !t.array) return ' As Variant';
	return ` As ${t.name}${t.fixedStringWidth === undefined ? '' : ` * ${t.fixedStringWidth}`}`;
}

const NUMBERS = new Set([
	'Byte',
	'Integer',
	'Long',
	'LongLong',
	'Single',
	'Double',
	'Currency',
	'Decimal',
]);

/** Whether a type is one of VBA's numbers. */
export const isNumber = (name: string): boolean => NUMBERS.has(name);

/** Whether a type is a string type. */
export const isString = (t: VbaType | null | undefined): boolean =>
	!!t && !t.array && !t.list && t.name === 'String';

/**
 * A hand-written module's array type as the Variant that holds it (`Dim xs As Variant`,
 * `xs = Array(1, 2)`): a TypeScript array literal is a Variant array, which a typed VBA array
 * cannot take.
 */
export function heldArray(t: VbaType): VbaType {
	if (!t.array || t.ref) return t;
	const item: VbaType =
		t.rank > 1
			? { ...t, rank: t.rank - 1, nullable: false }
			: { ...t, array: false, rank: 0, nullable: false };
	const held = listType(t.rank > 1 ? heldArray(item) : item);
	return t.nullable ? { ...held, nullable: true } : held;
}

/** The same type, of a Variant that need not hold the object; `isClass` knows the program's classes. */
export function heldInVariant(t: VbaType, isClass: (name: string) => boolean): VbaType {
	const cls = t.base ?? (isClass(t.name) ? t.name : null);
	return {
		...VARIANT,
		...(t.list && { list: t.list }),
		...(t.dict && { dict: t.dict }),
		...(t.shape && { shape: t.shape }),
		...(cls && { base: cls }),
		...(cls && t.args && { args: t.args }),
	};
}

/** A Variant of texts, numbers and booleans. */
export const PLAIN: VbaType = { ...VARIANT, plain: true };

/** One of two types of the same name: what holds of either. */
export const plainer = (a: VbaType, b: VbaType): VbaType => {
	const t = a.plain && !b.plain ? b : a;
	if ((!b.nul || a.nul) && (!b.mixed || a.mixed) && t === a) return a;
	return {
		...t,
		...((a.nul || b.nul) && { nul: true }),
		...((a.mixed || b.mixed) && { mixed: true }),
	};
};

/** Whether a value of a type is a text, a number, a boolean or missing. */
export const isPlainValue = (t: VbaType | null): boolean =>
	!!t &&
	!t.object &&
	!t.array &&
	!t.list &&
	!t.big &&
	!t.symbol &&
	(!!t.plain || (t.name !== 'Variant' && t.name !== 'Date'));
