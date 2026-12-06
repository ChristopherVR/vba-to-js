// TypeScript types as VBA types: the helpers' aliases (`Long`, `VbDate`, `Variant`), the native
// types (`string`, `number`, `boolean`), arrays, `Ref<T>` (a ByRef parameter), and the classes,
// interfaces (user-defined types) and enums of the program. The table of spellings is shared with
// the translator (`bridge/types`).
import type * as B from '@babel/types';
import { vbaIdentifier } from '../bridge/names';
import { VBA_TYPE_OF_TS } from '../bridge/types';

/** A VBA type as the reverse translator tracks it. */
export interface VbaType {
	/** `Long`, `String`, `Variant`, `Object`, a class, a user-defined type or an enum. */
	readonly name: string;
	/** Whether it is an array of `name` (`Dim a() As Long`). */
	readonly array: boolean;
	/** The rank of an array (`T[][]` is 2), 0 when not an array. */
	readonly rank: number;
	/** Whether a value of the type is an object reference (assigned with `Set`). */
	readonly object: boolean;
	/** Whether the TypeScript type was `Ref<T>`: a ByRef parameter or a reference cell. */
	readonly ref: boolean;
}

export const VARIANT: VbaType = {
	name: 'Variant',
	array: false,
	rank: 0,
	object: false,
	ref: false,
};

const scalar = (name: string, object = false): VbaType => ({ ...VARIANT, name, object });

/** What a name stands for, as far as the types go. */
export interface TypeNames {
	/** Whether `name` is a class of the program (or a host class such as `Range`). */
	isClass(name: string): boolean;
	/** Whether `name` is a user-defined type or an enum of the program. */
	isRecordOrEnum(name: string): boolean;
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

/** The last part of a type name (`Mod.Class` is `Class`). */
function typeName(n: B.TSEntityName): string {
	return n.type === 'Identifier' ? n.name : n.right.name;
}

/** A program or host type name as VBA (`Range`, `[My Type]`); built-in names are plain. */
const vbaTypeName = (name: string): string => vbaIdentifier(name);

/**
 * The VBA type of a TypeScript type, or null for `void` (a Sub). Returns `unsupported` set when
 * the type has no VBA spelling (a union, a function type); the caller reports it.
 */
export function vbaTypeOf(
	t: B.TSType | null | undefined,
	names: TypeNames,
): { type: VbaType | null; unsupported: boolean } {
	if (!t) return { type: VARIANT, unsupported: false };
	if (t.type === 'TSVoidKeyword' || t.type === 'TSUndefinedKeyword')
		return { type: null, unsupported: false };
	const keyword = KEYWORDS[t.type];
	if (keyword) {
		const vba = VBA_TYPE_OF_TS[keyword] ?? 'Variant';
		return { type: scalar(vba, vba === 'Object'), unsupported: false };
	}
	if (t.type === 'TSArrayType') {
		const inner = vbaTypeOf(t.elementType, names);
		const element = inner.type ?? VARIANT;
		return {
			type: { ...element, array: true, rank: element.rank + 1, ref: false },
			unsupported: inner.unsupported,
		};
	}
	if (t.type === 'TSParenthesizedType') return vbaTypeOf(t.typeAnnotation, names);
	if (t.type === 'TSUnionType') {
		// `T | null` and `T | undefined` are T; other unions have no VBA spelling.
		const rest = t.types.filter(
			(x) => x.type !== 'TSNullKeyword' && x.type !== 'TSUndefinedKeyword',
		);
		if (rest.length === 1) return vbaTypeOf(rest[0], names);
		return { type: VARIANT, unsupported: true };
	}
	if (t.type === 'TSTypeReference') {
		const name = typeName(t.typeName);
		const params = t.typeParameters?.params ?? [];
		if (name === 'Ref' && params.length === 1) {
			const inner = vbaTypeOf(params[0], names);
			return { type: { ...(inner.type ?? VARIANT), ref: true }, unsupported: inner.unsupported };
		}
		if (name === 'Array' && params.length === 1) {
			const inner = vbaTypeOf(params[0], names).type ?? VARIANT;
			return { type: { ...inner, array: true, rank: inner.rank + 1 }, unsupported: false };
		}
		const vba = VBA_TYPE_OF_TS[name];
		if (vba) return { type: scalar(vba, vba === 'Object'), unsupported: false };
		if (names.isRecordOrEnum(name)) return { type: scalar(vbaTypeName(name)), unsupported: false };
		// A class of the program, or a host class (`Range`, `Collection`, `Dictionary`).
		return { type: scalar(vbaTypeName(name), true), unsupported: false };
	}
	return { type: VARIANT, unsupported: true };
}

/** The `As` clause of a type (` As Long`), without the array parentheses. */
export function asClause(t: VbaType): string {
	return ` As ${t.name}`;
}

/** Whether a type is a string type. */
export const isString = (t: VbaType | null | undefined): boolean =>
	!!t && !t.array && t.name === 'String';
