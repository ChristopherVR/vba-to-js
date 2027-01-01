// TypeScript types as VBA types: the helpers' aliases (`Long`, `VbDate`, `Variant`), the native
// types (`string`, `number`, `boolean`), arrays, `Ref<T>` (a ByRef parameter), and the classes,
// interfaces (user-defined types) and enums of the program. The table of spellings is shared with
// the translator (`bridge/types`). A few TypeScript types have a substitute: `Map`, `Set`,
// `Record` and object types are a `Scripting.Dictionary` (an `Object`), a function type is a
// function object (`Object` with an `Apply` method), `Promise<T>` is `T`, and a union of literal
// types is their common type.
import type * as B from '@babel/types';
import { callSignature, isActing } from './acting-types';
import { fixedStringAliasWidth } from '../bridge/fixed-string';
import { vbaIdentifier } from './own-names';
import { VBA_TYPE_OF_TS } from '../bridge/types';
import { objectType, unionShape } from './object-types';
import { membersShape } from './shapes';
import {
	BIGINT,
	NOT_NUMBER,
	CALLABLE,
	dictType,
	ERROR_VALUE,
	matchType,
	PROMISE,
	regexType,
	scalar,
	isPlainValue,
	PLAIN,
	heldArray,
	VARIANT,
	type Takes,
	type TypeNames,
	type VbaType,
} from './vba-types';

export * from './vba-types';

/** Types of TypeScript's library, as `desugar/type-names.ts` spells them. */
const LIBRARY: Readonly<Record<string, VbaType>> = {
	' RegExp': regexType(),
	' RegExpMatch': matchType({}),
	' RegExpPlace': matchType({}, true),
	' bigint': BIGINT,
	' Promise': PROMISE,
	' Error': ERROR_VALUE,
	' Response': { ...scalar('Object', true), response: true },
	' NaN': NOT_NUMBER,
	' Symbol': { ...scalar('String'), symbol: true },
};

const KEYWORDS: Readonly<Record<string, string>> = {
	TSStringKeyword: 'string',
	TSNumberKeyword: 'number',
	TSBooleanKeyword: 'boolean',
	TSAnyKeyword: 'any',
	TSUnknownKeyword: 'unknown',
	TSObjectKeyword: 'object',
	TSBigIntKeyword: 'bigint',
};

/** An object type, with the interfaces it extends. */
export type ObjectLiteralType = B.TSTypeLiteral & { readonly extends?: readonly B.TSType[] };

/** The last part of a type name (`Mod.Class` is `Class`). */
function typeName(n: B.TSEntityName): string {
	return n.type === 'Identifier' ? n.name : n.right.name;
}

/** A program or host type name as VBA (`Range`, `[My Type]`); built-in names are plain. */
const vbaTypeName = (name: string): string => vbaIdentifier(name);

/** The types that parameters say they take. */
export function argumentTypes(
	params: readonly B.Node[],
	read: (t: B.TSType) => VbaType | null,
): Takes {
	const said = (n: B.Node | undefined): VbaType | null => {
		if (n?.type === 'AssignmentPattern') return said(n.left);
		if (n?.type === 'TSParameterProperty') return said(n.parameter);
		const t = (n as B.Identifier | undefined)?.typeAnnotation;
		const own = t?.type === 'TSTypeAnnotation' ? read(t.typeAnnotation) : null;
		return own && heldArray(own);
	};
	return (at) => {
		const last = params.at(-1);
		return last?.type === 'RestElement' && at >= params.length - 1
			? (said(last)?.list ?? null)
			: said(params[at]);
	};
}

type Result = { type: VbaType | null; unsupported: boolean };

/** The type of a union that null may be a part of. */
const orNull = (t: B.TSUnionType, held: VbaType): VbaType =>
	t.types.some((x) => x.type === 'TSNullKeyword') ? { ...held, nul: true } : held;

/** The aliases whose types are being read. */
const open = new Set<B.TSType>();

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
	if (t.type === 'TSFunctionType') {
		const gives = t.typeAnnotation?.typeAnnotation;
		const takes = argumentTypes(t.parameters, (x) => inner(x).type);
		return { type: { ...CALLABLE, returns: () => inner(gives).type, takes }, unsupported: false };
	}
	if (t.type === 'TSConstructorType') return { type: CALLABLE, unsupported: false };
	// An object with methods is one of a class, which a literal gets (desugar/object-classes.ts).
	if (t.type === 'TSTypeLiteral' && isActing(t))
		return { type: scalar('Object', true), unsupported: false };
	const read = (x: B.TSType | null | undefined): VbaType | null => inner(x).type;
	if (t.type === 'TSTypeLiteral') {
		const bases = ((t as ObjectLiteralType).extends ?? []).map((b) => () => read(b));
		const shape = membersShape(t.members, bases, read);
		const called = callSignature(t);
		if (called) {
			const fn = read({ ...called, type: 'TSFunctionType' } as unknown as B.TSFunctionType);
			return { type: fn && { ...fn, shape }, unsupported: false };
		}
		return { type: { ...dictType('record'), shape }, unsupported: false };
	}
	const object = objectType(t, names, read);
	if (object) return { type: object, unsupported: false };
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
			if (nullable && type?.array) return { ...only, type: { ...type, nullable: true } };
			if (
				nullable &&
				type?.object &&
				!type.list &&
				!t.types.some((x) => x.type === 'TSNullKeyword')
			)
				return { ...only, type: { ...type, undef: true } };
			if (!nullable || !type || type.object || type.match || type.big) return only;
			return { type: orNull(t, isPlainValue(type) ? PLAIN : VARIANT), unsupported: true };
		}
		const either = unionShape(rest.map(read));
		if (either) return { type: either, unsupported: false };
		const kinds = new Set(
			rest.map((x) => {
				const own = inner(x).type;
				return own ? `${own.name}${own.array || own.list ? '()' : ''}` : 'void';
			}),
		);
		const only = kinds.size === 1 ? inner(rest[0]).type : null;
		const isWhole = rest.length === t.types.length || !!only?.object;
		if (only && isWhole && !only.array && only.name !== 'Variant')
			return { type: only, unsupported: false };
		const isPlain = rest.length > 0 && rest.every((x) => isPlainValue(inner(x).type));
		const some = (at: RegExp): boolean => [...kinds].some((k) => at.test(k));
		const isMixed =
			isPlain && (some(/^Variant$/) || (some(/^String$/) ? kinds.size > 1 : some(/^Boolean$/)));
		const held = isMixed && kinds.size > 1 ? { ...PLAIN, mixed: true } : isPlain ? PLAIN : VARIANT;
		return { type: orNull(t, held), unsupported: true };
	}
	if (t.type === 'TSTypeReference') {
		const name = typeName(t.typeName);
		const params = t.typeParameters?.params ?? [];
		const known = LIBRARY[name];
		if (known) return { type: known, unsupported: false };
		if ((name === 'VbaSuffix' || name === 'VbaDefType') && params.length === 1) {
			const value = inner(params[0]);
			if (!value.type || value.type.object || value.type.array) return value;
			return {
				...value,
				type: { ...value.type, declarationStyle: name === 'VbaSuffix' ? 'suffix' : 'default' },
			};
		}
		if (
			(name === 'ByRef' || name === 'WithEvents') &&
			params.length === 1 &&
			!names.alias?.(name)
		) {
			const r = inner(params[0]);
			const mark = name === 'ByRef' ? { byRef: true } : { withEvents: true };
			return { type: { ...(r.type ?? VARIANT), ...mark }, unsupported: r.unsupported };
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
		if (name === 'Function') return { type: CALLABLE, unsupported: false };
		if (name === 'NullableString')
			return { type: { ...scalar('String'), nullText: true }, unsupported: false };
		// A type of the program can have the name of one of VBA's: `type Currency = 'EUR' | 'USD'`.
		const isOwn =
			!!names.alias?.(name) || !!names.constantEnum?.(name) || names.isRecordOrEnum(name);
		const vba = isOwn ? undefined : VBA_TYPE_OF_TS[name];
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
		// Its fields are read by name when the program runs: an object of a class may be there.
		if (names.isImplemented?.(name)) return { type: scalar('Object', true), unsupported: false };
		if (aliased) {
			// `type Json = string | Json[]`: a value of a type inside itself can be anything.
			if (open.has(aliased)) return { type: VARIANT, unsupported: false };
			open.add(aliased);
			try {
				return inner(aliased);
			} finally {
				open.delete(aliased);
			}
		}
		const constants = names.constantEnum?.(name);
		if (constants) return { type: constants, unsupported: false };
		if (names.isRecordOrEnum(name)) return { type: scalar(vbaTypeName(name)), unsupported: false };
		const applied = params.length > 0 && { args: params };
		if (names.isBase?.(name))
			return { type: { ...scalar('Object', true), base: name, ...applied }, unsupported: false };
		const library = names.libraryClass?.(name);
		if (library) return { type: scalar(library, true), unsupported: false };
		// A class of the program, or a host class (`Range`, `Collection`, `Dictionary`).
		return { type: { ...scalar(vbaTypeName(name), true), ...applied }, unsupported: false };
	}
	return { type: VARIANT, unsupported: true };
}
