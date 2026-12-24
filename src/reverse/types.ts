// TypeScript types as VBA types: the helpers' aliases (`Long`, `VbDate`, `Variant`), the native
// types (`string`, `number`, `boolean`), arrays, `Ref<T>` (a ByRef parameter), and the classes,
// interfaces (user-defined types) and enums of the program. The table of spellings is shared with
// the translator (`bridge/types`). A few TypeScript types have a substitute: `Map`, `Set`,
// `Record` and object types are a `Scripting.Dictionary` (an `Object`), a function type is a
// function object (`Object` with an `Apply` method), `Promise<T>` is `T`, and a union of literal
// types is their common type.
import type * as B from '@babel/types';
import { fixedStringAliasWidth } from '../bridge/fixed-string';
import { vbaIdentifier } from '../bridge/names';
import { VBA_TYPE_OF_TS } from '../bridge/types';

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
	/** A Scripting.Dictionary standing for a Map, Set or object. */
	readonly dict?: DictKind;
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
	/** A function value: an object whose `Apply` method calls the function. */
	readonly callable?: boolean;
}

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

const scalar = (name: string, object = false): VbaType => ({ ...VARIANT, name, object });

/** A value type by its VBA name (`Long`, `String`). */
export const typeNamed = (name: string): VbaType => scalar(name);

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

/** Types of TypeScript's library, as `desugar/type-names.ts` spells them. */
const LIBRARY: Readonly<Record<string, VbaType>> = {
	' RegExp': regexType(),
	' RegExpMatch': matchType({}),
	' RegExpPlace': matchType({}, true),
	' bigint': BIGINT,
	' Promise': PROMISE,
	' Error': ERROR_VALUE,
	' Response': { ...scalar('Object', true), response: true },
	' Symbol': { ...scalar('String'), symbol: true },
};

/** A function value. */
export const CALLABLE: VbaType = { ...scalar('Object', true), callable: true };

/** A TypeScript array held in a Variant, with the type of its items. */
export const listType = (item: VbaType = VARIANT): VbaType => ({ ...VARIANT, list: item });

export function arrayElement(type: VbaType | null): VbaType | null {
	if (!type) return null;
	if (type.list) return type.list;
	if (type.json) return type;
	if (!type.array) return null;
	return { ...type, array: type.rank > 1, rank: type.rank - 1 };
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
	isStringEnum?(name: string): boolean;
	/** The type a type alias stands for, when it is not a class or record name. */
	alias?(name: string): B.TSType | null;
}

const KEYWORDS: Readonly<Record<string, string>> = {
	TSStringKeyword: 'string',
	TSNumberKeyword: 'number',
	TSBooleanKeyword: 'boolean',
	TSAnyKeyword: 'any',
	TSUnknownKeyword: 'unknown',
	TSObjectKeyword: 'object',
	TSBigIntKeyword: 'bigint',
};

/** Generic types with a Dictionary substitute. */
const DICTIONARIES: Readonly<Record<string, DictKind>> = {
	Map: 'map',
	WeakMap: 'map',
	ReadonlyMap: 'map',
	Set: 'set',
	WeakSet: 'set',
	ReadonlySet: 'set',
	Record: 'record',
};

/** The last part of a type name (`Mod.Class` is `Class`). */
function typeName(n: B.TSEntityName): string {
	return n.type === 'Identifier' ? n.name : n.right.name;
}

/** A program or host type name as VBA (`Range`, `[My Type]`); built-in names are plain. */
const vbaTypeName = (name: string): string => vbaIdentifier(name);

type Result = { type: VbaType | null; unsupported: boolean };

/** The type of a literal type (`'a'`, `1`, `true`). */
function literalType(t: B.TSLiteralType): VbaType | null {
	const l = t.literal;
	if (l.type === 'StringLiteral' || l.type === 'TemplateLiteral') return scalar('String');
	if (l.type === 'NumericLiteral' || l.type === 'UnaryExpression') return scalar('Double');
	if (l.type === 'BooleanLiteral') return scalar('Boolean');
	return null;
}

/**
 * The VBA type of a TypeScript type, or null for `void` (a Sub). Returns `unsupported` set when
 * the type has no VBA spelling (a union of unrelated types); the caller reports it.
 */
export function vbaTypeOf(t: B.TSType | null | undefined, names: TypeNames, depth = 0): Result {
	if (!t) return { type: VARIANT, unsupported: false };
	if (depth > 32) return { type: VARIANT, unsupported: true };
	const inner = (x: B.TSType | null | undefined): Result => vbaTypeOf(x, names, depth + 1);
	if (t.type === 'TSVoidKeyword' || t.type === 'TSUndefinedKeyword')
		return { type: null, unsupported: false };
	const keyword = KEYWORDS[t.type];
	if (keyword) {
		const vba = VBA_TYPE_OF_TS[keyword] ?? 'Variant';
		return { type: scalar(vba, vba === 'Object'), unsupported: false };
	}
	if (t.type === 'TSArrayType') {
		const element = inner(t.elementType);
		const e = element.type ?? VARIANT;
		return {
			type: { ...e, array: true, rank: e.rank + 1, ref: false },
			unsupported: element.unsupported,
		};
	}
	if (t.type === 'TSParenthesizedType' || t.type === 'TSTypeOperator')
		return inner(t.typeAnnotation);
	if (t.type === 'TSFunctionType' || t.type === 'TSConstructorType')
		return { type: CALLABLE, unsupported: false };
	// An object with methods is one of a class, which a literal gets (desugar/object-classes.ts).
	if (t.type === 'TSTypeLiteral' && t.members.some((m) => m.type === 'TSMethodSignature'))
		return { type: scalar('Object', true), unsupported: false };
	if (t.type === 'TSTypeLiteral') return { type: dictType('record'), unsupported: false };
	if (t.type === 'TSLiteralType') return { type: literalType(t) ?? VARIANT, unsupported: false };
	if (t.type === 'TSUnionType') {
		// `T | null` and `T | undefined` are T for an object type (Nothing is the missing value),
		// else a Variant (Empty is); literals of one kind are that kind.
		const rest = t.types.filter(
			(x) => x.type !== 'TSNullKeyword' && x.type !== 'TSUndefinedKeyword',
		);
		if (rest.length === 1) {
			const only = inner(rest[0]);
			const nullable = rest.length < t.types.length;
			const { type } = only;
			if (!nullable || !type || type.object || type.array || type.match || type.big) return only;
			return { type: VARIANT, unsupported: true };
		}
		const kinds = new Set(rest.map((x) => inner(x).type?.name ?? 'void'));
		const only = kinds.size === 1 ? inner(rest[0]).type : null;
		if (only && !only.array && only.name !== 'Variant') return { type: only, unsupported: false };
		return { type: VARIANT, unsupported: true };
	}
	if (t.type === 'TSTypeReference') {
		const name = typeName(t.typeName);
		const params = t.typeParameters?.params ?? [];
		const library = LIBRARY[name];
		if (library) return { type: library, unsupported: false };
		if ((name === 'VbaSuffix' || name === 'VbaDefType') && params.length === 1) {
			const value = inner(params[0]);
			if (!value.type || value.type.object || value.type.array) return value;
			return {
				...value,
				type: { ...value.type, declarationStyle: name === 'VbaSuffix' ? 'suffix' : 'default' },
			};
		}
		if (name === 'Ref' && params.length === 1) {
			const r = inner(params[0]);
			return { type: { ...(r.type ?? VARIANT), ref: true }, unsupported: r.unsupported };
		}
		if ((name === 'Array' || name === 'ReadonlyArray') && params.length === 1) {
			const e = inner(params[0]).type ?? VARIANT;
			return { type: { ...e, array: true, rank: e.rank + 1 }, unsupported: false };
		}
		if (name === 'TemplateStringsArray')
			return { type: { ...scalar('String'), array: true, rank: 1 }, unsupported: false };
		// An array, a Dictionary or the values of a generator.
		if (/^(?:Async)?(?:Iterable|IterableIterator|Generator)$/.test(name))
			return { type: VARIANT, unsupported: false };
		if (name === 'Promise' && params.length === 1) return inner(params[0]);
		const dict = DICTIONARIES[name];
		if (dict) return { type: dictType(dict), unsupported: false };
		if (name === 'Function') return { type: CALLABLE, unsupported: false };
		if (name === 'NullableString')
			return { type: { ...scalar('String'), nullText: true }, unsupported: false };
		const vba = VBA_TYPE_OF_TS[name];
		if (vba) return { type: scalar(vba, vba === 'Object'), unsupported: false };
		const aliased = names.alias?.(name);
		const width = fixedStringAliasWidth(name);
		if (
			t.typeName.type === 'Identifier' &&
			width !== undefined &&
			params.length === 0 &&
			aliased?.type === 'TSStringKeyword'
		)
			return { type: { ...scalar('String'), fixedStringWidth: width }, unsupported: false };
		if (aliased) return inner(aliased);
		if (names.isStringEnum?.(name)) return { type: scalar('String'), unsupported: false };
		if (names.isRecordOrEnum(name)) return { type: scalar(vbaTypeName(name)), unsupported: false };
		if (names.isBase?.(name))
			return { type: { ...scalar('Object', true), base: name }, unsupported: false };
		// A class of the program, or a host class (`Range`, `Collection`, `Dictionary`).
		return { type: scalar(vbaTypeName(name), true), unsupported: false };
	}
	return { type: VARIANT, unsupported: true };
}

/** The `As` clause of a type (` As Long`), without the array parentheses. */
export function asClause(t: VbaType): string {
	if (t.missing && !t.list && !t.array) return ' As Variant';
	return ` As ${t.name}${t.fixedStringWidth === undefined ? '' : ` * ${t.fixedStringWidth}`}`;
}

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
	const item: VbaType = t.rank > 1 ? { ...t, rank: t.rank - 1 } : { ...t, array: false, rank: 0 };
	return listType(t.rank > 1 ? heldArray(item) : item);
}
