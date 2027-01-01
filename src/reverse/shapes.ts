// What the items of a Dictionary are: the fields of an object type or literal, the values of a
// Record or a Map. `q.a.b.c` is `q("a")("b")("c")` only when each part on the way is known to be a
// Dictionary too, so a type carries the shape of what is inside it. A shape is read when it is
// asked for, as an object type can contain itself.
import type * as B from '@babel/types';
import { copyOf, rewrite } from './desugar/rewrite';
import {
	dictType,
	heldArray,
	kept,
	listType,
	isPlainValue,
	plainer,
	VARIANT,
	type Field,
	type Generic,
	type Shape,
	type VbaType,
} from './vba-types';

export type { Generic, Shape } from './vba-types';

/** The type of a part: null for a Variant that says nothing of what it holds. */
export function part(t: VbaType | null | undefined): VbaType | null {
	if (!t) return null;
	const own = heldArray(t);
	return isPlain(own) ? null : kept(own);
}

/** A Variant of which nothing is known. */
export const isPlain = (t: VbaType): boolean =>
	t.name === 'Variant' &&
	!(t.list || t.array || t.big || t.json || t.error || t.match || t.symbol || t.dict || t.base);

/** What an item is that need not be there: a value of a basic type may then be undefined. */
const loose = (t: VbaType | null): VbaType | null =>
	t && (t.object || t.list || t.dict || t.json) ? t : null;

const isDouble = (t: VbaType | null): boolean => t?.name === 'Double' && !t.list && !t.array;

/** An object that need not be there: Empty then, so only a Variant takes it. */
export const maybe = (t: VbaType | null): VbaType | null =>
	t?.object && !t.list && !t.missing ? { ...t, missing: true } : t;

/** What a field that may be left out gives: a number or a text that need not be there. */
const leftOut = (t: VbaType | null): VbaType | null =>
	!t || t.object || t.list || t.array || t.dict || t.name === 'Variant' || t.missing
		? maybe(t)
		: { ...t, missing: true };

const allowsNothing = (t: B.Node | null | undefined): boolean =>
	t?.type === 'TSParenthesizedType'
		? allowsNothing(t.typeAnnotation)
		: t?.type === 'TSUnionType' &&
			t.types.some((x) => x.type === 'TSUndefinedKeyword' || x.type === 'TSNullKeyword');

type Member = B.TSPropertySignature | B.TSMethodSignature | B.TSIndexSignature;

/** `{ a: number; b?: Inner; [key: string]: T }`. */
export function membersShape(
	members: readonly B.Node[],
	bases: readonly (() => VbaType | null)[],
	read: (t: B.TSType | null | undefined) => VbaType | null,
): Shape {
	const fields = new Map<string, B.TSPropertySignature | B.TSMethodSignature>();
	let index: B.TSIndexSignature | null = null;
	for (const m of members) {
		if (m.type === 'TSIndexSignature') index = m;
		if (m.type !== 'TSPropertySignature' && m.type !== 'TSMethodSignature') continue;
		const name = keyOf(m.key, m.computed);
		if (name !== null) fields.set(name, m);
	}
	const inherited = (): Shape[] => bases.flatMap((b) => b()?.shape ?? []);
	const typeOf = (m: Member): VbaType | null => {
		if (m.type === 'TSMethodSignature')
			return read({ ...m, type: 'TSFunctionType' } as unknown as B.TSFunctionType);
		const said = m.typeAnnotation?.typeAnnotation as B.TSType | undefined;
		const t = said ? part(read(said)) : null;
		return allowsNothing(said) ? maybe(t) : t;
	};
	const holdsPlain = (m: Member): boolean =>
		m.type !== 'TSMethodSignature' &&
		isPlainValue(read(m.typeAnnotation?.typeAnnotation as B.TSType | undefined));
	return {
		get names() {
			return [...fields.keys(), ...inherited().flatMap((s) => s.names)];
		},
		field(name) {
			const m = fields.get(name);
			if (m) return { type: typeOf(m), optional: !!m.optional, plain: holdsPlain(m) };
			for (const s of inherited()) {
				const f = s.field(name);
				if (f) return f;
			}
			return undefined;
		},
		...(index && {
			item: () => loose(typeOf(index as B.TSIndexSignature)),
			hasNumbers: () => isDouble(typeOf(index as B.TSIndexSignature)),
			isPlain: () => holdsPlain(index as B.TSIndexSignature),
		}),
	};
}

/** The name of a key that is written out. */
export function keyOf(key: B.Node, computed?: boolean | null): string | null {
	if (key.type === 'Identifier') return computed ? null : key.name;
	return key.type === 'StringLiteral' || key.type === 'NumericLiteral' ? String(key.value) : null;
}

/** The shape of fields that are all known. */
export const fieldsShape = (fields: ReadonlyMap<string, VbaType | null>): Shape => ({
	names: [...fields.keys()],
	field: (name) =>
		fields.has(name)
			? {
					type: fields.get(name) ?? null,
					optional: false,
					plain: isPlainValue(fields.get(name) ?? null),
				}
			: undefined,
});

/** A Record, a Map or a Set: every key gives an `item`. */
export const itemShape = (item: () => VbaType | null, key?: () => VbaType | null): Shape => ({
	names: [],
	field: () => undefined,
	item: () => loose(part(item())),
	hasNumbers: () => isDouble(part(item())),
	isPlain: () => isPlainValue(item()),
	...(key && { key: () => part(key()) }),
});

/** The shape of a Map made of pairs or a Set made of items: `item` is what the array holds. */
export function collectionOf(dict: 'map' | 'set', item: VbaType | null): VbaType {
	if (!item) return dictType(dict);
	const at = (i: string) => (): VbaType | null => item.shape?.field(i)?.type ?? null;
	const shape =
		dict === 'set'
			? itemShape(
					() => null,
					() => item,
				)
			: itemShape(at('1'), at('0'));
	return { ...dictType(dict), shape };
}

/** `A & B`. */
export const bothShapes = (shapes: readonly Shape[]): Shape => {
	const item = shapes.find((s) => s.item)?.item;
	return {
		get names() {
			return shapes.flatMap((s) => s.names);
		},
		field: (name) => shapes.map((s) => s.field(name)).find((f) => f),
		...(item && { item }),
	};
};

/** `Partial<T>` and `Required<T>`. */
export const withOptional = (shape: Shape, optional: boolean): Shape => ({
	...shape,
	field(name) {
		const f = shape.field(name);
		return f && { ...f, type: optional ? loose(f.type) : f.type, optional };
	},
});

/** `A | B`, or the items of an array: what holds of either. */
export function joinTypes(a: VbaType | null, b: VbaType | null): VbaType | null {
	if (!a || !b || a === b) return a && b ? a : null;
	if (a.dict && a.dict === b.dict) {
		const { shape: one } = a;
		const { shape: two } = b;
		const t = one && two ? { ...dictType(a.dict), shape: joinShapes(one, two) } : dictType(a.dict);
		return a.missing || b.missing ? { ...t, missing: true } : t;
	}
	if (a.dict || b.dict) return null;
	if (a.callable && b.callable) {
		const [x, y] = [a.returns, b.returns];
		const { returns: _, ...own } = a;
		return x && y ? { ...own, returns: () => joinTypes(x(), y()) } : own;
	}
	if (a.list && b.list) return listType(joinTypes(part(a.list), part(b.list)) ?? VARIANT);
	return a.name === b.name && !!a.list === !!b.list && !!a.big === !!b.big && !!a.json === !!b.json
		? b.missing
			? b
			: a.missing && a.object
				? a
				: plainer(a, b)
		: null;
}

const joinShapes = (a: Shape, b: Shape): Shape => ({
	get names() {
		return [...new Set([...a.names, ...b.names])];
	},
	field(name) {
		const [x, y] = [a.field(name), b.field(name)];
		if (!x || !y) {
			const only = x ?? y;
			return only && { ...only, type: loose(only.type), optional: true };
		}
		return {
			type: joinTypes(x.type, y.type),
			optional: x.optional || y.optional,
			plain: !!x.plain && !!y.plain,
		};
	},
	...(a.item && b.item && { item: () => joinTypes(a.item?.() ?? null, b.item?.() ?? null) }),
	isPlain: () => !!a.isPlain?.() && !!b.isPlain?.(),
	...(a.key && b.key && { key: () => joinTypes(a.key?.() ?? null, b.key?.() ?? null) }),
});

/** The type of one item of an array or a tuple. */
export function itemOf(t: VbaType, index: B.Node): VbaType | null {
	const known = index.type === 'NumericLiteral' ? t.shape?.field(String(index.value)) : undefined;
	return known ? known.type : part(t.list);
}

/** What `object.name` or `object[key]` of a record gives. */
export function fieldOf(t: VbaType, name: string | null): Field | undefined {
	const known = name === null ? undefined : t.shape?.field(name);
	if (known) return known.optional ? { type: leftOut(known.type), optional: true } : known;
	return t.shape?.item && { type: maybe(t.shape.item()), optional: true };
}

/** What every value of an object has in common (`Object.values(o)`). */
export function valuesOf(t: VbaType): VbaType | null {
	const { shape } = t;
	if (!shape) return null;
	if (shape.item) return shape.item();
	const types = shape.names.map((n) => shape.field(n)?.type ?? null);
	return types.length ? types.reduce(joinTypes) : null;
}

/** What `for ... of` gives of a value: an item, a pair of a Map or a value of a Set. */
export function iteratedOf(t: VbaType | null): VbaType | null {
	if (t?.name === 'String' && !t.array && !t.list) return t;
	if (!t?.dict) return t?.list ? part(t.list) : null;
	const key = t.shape?.key?.() ?? null;
	return t.dict === 'map' ? tupleType([key, t.shape?.item?.() ?? null]) : key;
}

/** Whether a type tells of an object or an array, not only of a basic value. */
export const isStructured = (t: VbaType | null | undefined): t is VbaType =>
	!!t && (t.object || !!t.list || !!t.dict);

/** A tuple: an array whose items have types of their own. */
export function tupleType(items: readonly (VbaType | null)[]): VbaType {
	const [first] = items;
	const common = items.length ? items.reduce(joinTypes, first ?? null) : null;
	return {
		...listType(common ?? VARIANT),
		shape: fieldsShape(new Map(items.map((t, i) => [String(i), t]))),
	};
}

/** The type a generic one is with these arguments. */
export const applied = ({ names, type }: Generic, args: readonly B.TSType[]): B.TSType =>
	({
		type: 'TSParenthesizedType',
		typeAnnotation: appliedNode(names, type, args),
	}) as B.TSParenthesizedType;

/** A copy of a type or a member with arguments in place of the type parameters `names`. */
export function appliedNode<T extends B.Node>(
	names: readonly string[],
	node: T,
	args: readonly B.TSType[],
): T {
	const root = { type: 'TSParenthesizedType', typeAnnotation: copyOf(node) };
	rewrite(root as unknown as B.Node, (t) => {
		if (t.type !== 'TSTypeReference' || t.typeName.type !== 'Identifier') return;
		const arg = args[names.indexOf(t.typeName.name)];
		return arg && copyOf(arg);
	});
	return root.typeAnnotation;
}
