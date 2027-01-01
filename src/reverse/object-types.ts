// The types TypeScript writes with other object types, as Dictionaries with a shape: `Record`,
// `Map`, `Set`, `Partial`, `Pick`, `A & B`, `A | B`, tuples and generic interfaces.
import type * as B from '@babel/types';
import {
	applied,
	bothShapes,
	fieldsShape,
	itemShape,
	joinTypes,
	part,
	tupleType,
	withOptional,
	type Shape,
} from './shapes';
import {
	dictType,
	listType,
	VARIANT,
	type DictKind,
	type TypeNames,
	type VbaType,
} from './vba-types';

type Read = (t: B.TSType | null | undefined) => VbaType | null;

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

const record = (shape?: Shape): VbaType => ({ ...dictType('record'), ...(shape && { shape }) });

/** The type arguments of a reference or a `new`. */
export const argumentsOf = (n: B.Node): readonly B.TSType[] => {
	const p = (n as { typeParameters?: B.Node | null }).typeParameters;
	return p?.type === 'TSTypeParameterInstantiation' ? p.params : [];
};

/** `Map<K, V>`, `Set<T>`, `Record<K, V>`; null for another name. */
export function dictionaryType(
	name: string,
	args: readonly B.TSType[],
	read: Read,
): VbaType | null {
	if (!Object.hasOwn(DICTIONARIES, name)) return null;
	const dict = DICTIONARIES[name] as DictKind;
	const [first, second] = args;
	if (!first) return dictType(dict);
	if (dict === 'set')
		return {
			...dictType(dict),
			shape: itemShape(
				() => null,
				() => read(first),
			),
		};
	const names = dict === 'record' ? literalNames(first) : null;
	if (names) {
		const value = part(read(second));
		return record(fieldsShape(new Map(names.map((n) => [n, value]))));
	}
	const shape = itemShape(
		() => read(second),
		() => read(first),
	);
	return { ...dictType(dict), shape };
}

/** The texts of `'a' | 'b'`. */
function literalNames(t: B.TSType | undefined): string[] | null {
	if (t?.type === 'TSParenthesizedType') return literalNames(t.typeAnnotation);
	const each = t?.type === 'TSUnionType' ? t.types : t ? [t] : [];
	const out = each.flatMap((x) =>
		x.type === 'TSLiteralType' && x.literal.type === 'StringLiteral' ? [x.literal.value] : [],
	);
	return out.length && out.length === each.length ? out : null;
}

/** What a type made of object types is; null for one that is not. */
export function objectType(t: B.TSType, names: TypeNames, read: Read): VbaType | null {
	switch (t.type) {
		case 'TSIntersectionType': {
			const all = t.types.map(read);
			// `((n: number) => number) & { hits: number }`
			const fn = all.find((p) => p?.callable);
			if (fn) return { ...fn, shape: bothShapes(all.flatMap((p) => p?.shape ?? [])) };
			// (An object of a class, whose other members are found when the program runs.)
			if (all.some((p) => p?.object && !p.dict && !p.list && !p.array))
				return { ...VARIANT, name: 'Object', object: true };
			return all.every((p) => p?.dict === 'record')
				? record(bothShapes(all.flatMap((p) => p?.shape ?? [])))
				: null;
		}
		case 'TSMappedType':
			return record();
		case 'TSTupleType': {
			const items = t.elementTypes.map((e) =>
				e.type !== 'TSNamedTupleMember' ? e : e.optional ? null : e.elementType,
			);
			if (items.some((e) => !e || e.type === 'TSRestType' || e.type === 'TSOptionalType'))
				return listType();
			return tupleType(items.map((e) => part(read(e))));
		}
		case 'TSTypeReference':
			return t.typeName.type === 'Identifier'
				? named(t.typeName.name, argumentsOf(t), names, read)
				: null;
		default:
			return null;
	}
}

function named(
	name: string,
	args: readonly B.TSType[],
	names: TypeNames,
	read: Read,
): VbaType | null {
	const generic = args.length && !names.isImplemented?.(name) ? names.generic?.(name) : null;
	if (generic) return read(applied(generic, args));
	const dictionary = dictionaryType(name, args, read);
	if (dictionary) return dictionary;
	const [first] = args;
	if (!first) return null;
	const of = (): VbaType | null => read(first);
	switch (name) {
		case 'Readonly':
		case 'NonNullable':
		case 'Awaited':
			return of();
		case 'Partial':
		case 'Required': {
			const shape = of()?.shape;
			return record(shape && withOptional(shape, name === 'Partial'));
		}
		case 'Pick':
		case 'Omit':
			return record(chosen(of()?.shape, literalNames(args[1]), name === 'Pick'));
		default:
			return null;
	}
}

/** The shape with the fields named only, or with the others. */
function chosen(
	shape: Shape | undefined,
	names: readonly string[] | null,
	isPick: boolean,
): Shape | undefined {
	if (!shape || !names) return shape;
	const has = (name: string): boolean => names.includes(name) === isPick;
	return {
		...shape,
		field: (name) => (has(name) ? shape.field(name) : undefined),
		names: shape.names.filter(has),
	};
}

/** `A | B` of object types that are Dictionaries of one kind. */
export function unionShape(types: readonly (VbaType | null)[]): VbaType | null {
	const [first] = types;
	if (types.length < 2 || !first?.dict || first.array) return null;
	if (types.every((t) => t?.dict === first.dict && !t?.array)) return types.reduce(joinTypes);
	// (`Node | string` holds no object at times: a Variant.)
	const isObject = types.every((t) => !!t?.object && !t.array && !t.list);
	return isObject ? { ...VARIANT, name: 'Object', object: true } : null;
}
