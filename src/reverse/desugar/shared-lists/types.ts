// The types of a program whose shared arrays became objects: `Item[]` is `SharedList<Item>` where the
// variable, field or result it is of holds one.
import type * as B from '@babel/types';
import { copyOf, find, id } from '../rewrite';
import type { Cell } from './cell';

const LISTS = /^(?:Readonly)?Array$/;
/** Types whose last argument is what is in them, and those that stand for what they hold. */
const HOLDS =
	/^(?:Readonly)?(?:Map|Set)$|^Weak(?:Map|Set)$|^Record$|^(?:Async)?(?:Iterable|Iterator|IterableIterator|Generator)$/;
const WRAPS = /^(?:Promise|Awaited|Readonly|NonNullable|Required|Partial)$/;

const any = (): B.TSType => ({ type: 'TSAnyKeyword' }) as B.TSType;

export class ListTypes {
	/** The type of the items of each cell, by its root, once the program says one. */
	private readonly items = new Map<Cell, B.TSType>();

	constructor(
		private readonly name: string,
		private readonly shared: ReadonlySet<Cell>,
		private readonly aliasNamed: (name: string) => B.TSType | null,
		/** Whether a type of that name is known everywhere. */
		private readonly isKnown: (name: string) => boolean,
	) {}

	isShared(cell: Cell): boolean {
		return this.shared.has(cell.root);
	}

	/** `SharedList<T>` for a parameter that says no type. */
	list(cell: Cell): B.TSType {
		return this.of(this.items.get(cell.root) ?? any());
	}

	/** `SharedList<T> | undefined` for a variable that says no type. */
	maybeList(cell: Cell): B.TSType {
		const list = this.list(cell);
		return { type: 'TSUnionType', types: [list, { type: 'TSUndefinedKeyword' }] } as B.TSUnionType;
	}

	itemOf(cell: Cell, isOpen = false): B.TSType {
		const known = this.items.get(cell.root);
		return known ? copyOf(known) : isOpen ? this.found(cell.item) : any();
	}

	/** What a value is by what is put in it, where the program has no types. */
	found(cell: Cell, depth = 0): B.TSType {
		const { root } = cell;
		if (root.isObject || root.isMixed || depth > 4) return any();
		const item = this.isShared(cell) || root.made.size ? this.found(root.item, depth + 1) : any();
		if (this.isShared(cell)) return this.of(item);
		return root.made.size ? ({ type: 'TSArrayType', elementType: item } as B.TSArrayType) : any();
	}

	/** Whether a type has a shared array in it. */
	isOfShared(t: B.Node): boolean {
		return (
			find(t, (n): n is B.Identifier => n.type === 'Identifier' && n.name === this.name).length > 0
		);
	}

	private of(item: B.TSType): B.TSType {
		return {
			type: 'TSTypeReference',
			typeName: id(this.name),
			typeParameters: { type: 'TSTypeParameterInstantiation', params: [copyOf(item)] },
		} as B.TSTypeReference;
	}

	private known(t: B.TSType): boolean {
		if (t.type === 'TSArrayType') return this.known(t.elementType);
		if (t.type === 'TSUnionType') return t.types.every((x) => this.known(x));
		if (t.type === 'TSTypeReference')
			return (
				t.typeName.type === 'Identifier' &&
				(t.typeName.name === this.name || this.isKnown(t.typeName.name)) &&
				(t.typeParameters?.params ?? []).every((x) => this.known(x))
			);
		return /^TS(?:String|Number|Boolean|Any|Unknown|Null|Undefined)Keyword$/.test(t.type);
	}

	private listOf(item: B.TSType, cell: Cell): B.TSType {
		const inner = this.write(item, cell.item);
		if (this.known(inner) && !this.items.has(cell.root)) this.items.set(cell.root, inner);
		return this.of(inner);
	}

	/** The type of what is in `cell`: the same node when nothing in it changes. */
	write(t: B.TSType, cell: Cell, depth = 0): B.TSType {
		const shared = this.isShared(cell);
		switch (t.type) {
			case 'TSParenthesizedType':
				return this.write(t.typeAnnotation, cell, depth);
			case 'TSTypeOperator':
				return t.operator === 'readonly' ? this.write(t.typeAnnotation, cell, depth) : t;
			case 'TSArrayType':
				if (shared) return this.listOf(t.elementType, cell);
				return this.with(t, 'elementType', this.write(t.elementType, cell.item, depth));
			case 'TSTupleType':
				if (shared) return this.of(any());
				return this.each(t, 'elementTypes', (x) => {
					const { type, elementType } = x as B.Node as B.TSNamedTupleMember;
					const inner = type === 'TSNamedTupleMember' ? elementType : x;
					const next = this.write(inner, cell.item, depth);
					return next === inner ? x : next;
				});
			case 'TSUnionType':
				return this.each(t, 'types', (x) => this.write(x, cell, depth));
			case 'TSFunctionType': {
				const result = t.typeAnnotation?.typeAnnotation;
				t.parameters.forEach((p, i) => this.annotate(p, cell.parameter(i)));
				if (result && t.typeAnnotation)
					t.typeAnnotation.typeAnnotation = this.write(result, cell.result, depth);
				return t;
			}
			case 'TSTypeReference':
				return this.reference(t, cell, depth);
			default:
				return t;
		}
	}

	/** Writes the annotation of an identifier or a member. */
	annotate(n: B.Node, cell: Cell): void {
		const { typeAnnotation: a } = n as { typeAnnotation?: B.TSTypeAnnotation | null };
		if (a?.type === 'TSTypeAnnotation') a.typeAnnotation = this.write(a.typeAnnotation, cell);
	}

	private reference(t: B.TSTypeReference, cell: Cell, depth: number): B.TSType {
		if (t.typeName.type !== 'Identifier') return t;
		const { name } = t.typeName;
		const args = t.typeParameters?.params ?? [];
		const last = args.length - 1;
		const inside = (at: number, of: Cell): B.TSType => {
			const from = args[at];
			if (!from || !t.typeParameters) return t;
			const next = this.write(from, of, depth);
			if (next === from) return t;
			const params = args.map((a, i) => (i === at ? next : a));
			return { ...t, typeParameters: { ...t.typeParameters, params } };
		};
		if (LISTS.test(name)) {
			if (!this.isShared(cell)) return inside(0, cell.item);
			return this.listOf(args[0] ?? any(), cell);
		}
		if (HOLDS.test(name))
			return inside(/^(?:Async)?(?:Generator|Iterator)$/.test(name) ? 0 : last, cell.item);
		if (WRAPS.test(name)) return inside(0, cell);
		const alias = depth < 4 && !args.length ? this.aliasNamed(name) : null;
		if (!alias || /^TS(?:TypeLiteral|FunctionType)$/.test(alias.type)) return t;
		const copy = copyOf(alias);
		const next = this.write(copy, cell, depth + 1);
		return next === copy ? t : next;
	}

	private with<T extends B.TSType>(t: T, key: string, next: B.TSType): T {
		return (t as unknown as Record<string, unknown>)[key] === next ? t : { ...t, [key]: next };
	}

	private each<T extends B.TSType>(t: T, key: string, by: (x: B.TSType) => B.TSType): T {
		const from = (t as unknown as Record<string, B.TSType[]>)[key] ?? [];
		const next = from.map(by);
		return next.some((x, i) => x !== from[i]) ? { ...t, [key]: next } : t;
	}
}
