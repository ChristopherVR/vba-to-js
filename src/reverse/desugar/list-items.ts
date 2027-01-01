// What the items of a list are, for receivers.ts: of `shapes[0]`, of `x` in `for (const x of shapes)`
// and in `shapes.map((x) => ...)`, as far as the declaration of the list tells it.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import type { Project } from './files';
import { find, isFunction, keyName } from './rewrite';

/** Methods that hand each item to a function, by the place of the item in what it takes. */
const WALKS: Readonly<Record<string, number>> = {
	...{ map: 0, filter: 0, forEach: 0, some: 0, every: 0, find: 0, findIndex: 0, findLast: 0 },
	...{ flatMap: 0, reduce: 1, reduceRight: 1 },
};

/** Methods that give a list of the same items. */
const SAME = /^(?:filter|slice|sort|reverse|concat|toSorted|toReversed|splice)$/;

/** Methods that give one item. */
const ONE = /^(?:find|findLast|at|pop|shift)$/;

/** What the reader of receivers finds out for the items. */
export interface Reader<T> {
	/** The type that says what a list is: that of its declaration, field or result. */
	typeOf(e: B.Node): B.TSType | null;
	typed(t: B.TSType): T | null;
	of(e: B.Node, depth: number): T | null;
	/** What a variable starts with. */
	startOf(e: B.Node): B.Node | null;
}

const methodName = (e: B.Node): string | null =>
	(e.type === 'CallExpression' || e.type === 'OptionalCallExpression') &&
	(e.callee.type === 'MemberExpression' || e.callee.type === 'OptionalMemberExpression')
		? keyName({ key: e.callee.property, computed: e.callee.computed } as unknown as B.Node)
		: null;

const listOf = (e: B.Node): B.Node => ((e as B.CallExpression).callee as B.MemberExpression).object;

export class ListItems<T> {
	/** The list that gives each parameter of a callback and each variable of a loop its value. */
	private readonly lists = new Map<B.Node, B.Node>();

	constructor(
		project: Project,
		private readonly reader: Reader<T>,
	) {
		for (const { program } of project.files)
			for (const n of find(program, (_): _ is B.Node => true)) this.read(n);
	}

	private read(n: B.Node): void {
		if (n.type === 'ForOfStatement' && n.left.type === 'VariableDeclaration') {
			for (const d of n.left.declarations) this.lists.set(d, n.right);
			return;
		}
		const name = methodName(n);
		if (name === null || !Object.hasOwn(WALKS, name)) return;
		const f = (n as B.CallExpression).arguments[0];
		const p = f && isFunction(f) ? f.params[WALKS[name] as number] : null;
		if (p) this.lists.set(p, listOf(n));
	}

	/** The item that a declaration without a type stands for. */
	variable(declaration: B.Node, depth: number): T | null {
		const list = this.lists.get(declaration);
		return list ? this.item(list, depth + 1) : null;
	}

	/** `list[i]`, `list.find(f)`. */
	one(e: B.Node, depth: number): T | null {
		if (e.type === 'MemberExpression' || e.type === 'OptionalMemberExpression')
			return e.computed ? this.item(e.object, depth + 1) : null;
		return ONE.test(methodName(e) ?? '') ? this.item(listOf(e), depth + 1) : null;
	}

	/** What each item of a list is. */
	private item(list: B.Node, depth: number): T | null {
		if (depth > 12) return null;
		const e = plain(list);
		if (e.type === 'ArrayExpression') {
			const all = e.elements.map((x) =>
				!x
					? null
					: x.type === 'SpreadElement'
						? this.item(x.argument, depth + 1)
						: this.reader.of(x, depth + 1),
			);
			return all.length && new Set(all).size === 1 ? (all[0] as T | null) : null;
		}
		if (SAME.test(methodName(e) ?? '')) return this.item(listOf(e), depth + 1);
		const t = list.type === 'TSAsExpression' ? list.typeAnnotation : this.reader.typeOf(e);
		if (t) return this.ofType(t);
		const start = this.reader.startOf(e);
		return start ? this.item(start, depth + 1) : null;
	}

	private ofType(t: B.TSType): T | null {
		if (t.type === 'TSArrayType') return this.reader.typed(t.elementType);
		if (t.type === 'TSTypeOperator' || t.type === 'TSParenthesizedType')
			return this.ofType(t.typeAnnotation);
		if (t.type !== 'TSTypeReference' || t.typeName.type !== 'Identifier') return null;
		const [of] = t.typeParameters?.params ?? [];
		return of && /^(?:(?:Readonly)?(?:Array|Set)|Iterable|Generator)$/.test(t.typeName.name)
			? this.reader.typed(of as B.TSType)
			: null;
	}
}
