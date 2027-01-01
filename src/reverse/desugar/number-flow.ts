// Where the numbers of hand-written code come from: a variable from what is stored in it, a parameter
// from the arguments of the calls, a call from the results of the function, a field from what objects
// with a field of that name are given, an item from what is put in the array. The pass for NaN (not-numbers.ts) goes back along it from the
// places where a program asks whether something is a number.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import type { Project } from './files';
import { NameIndex, nameOf } from './name-index';
import { isFunction } from './rewrite';
import type { Binding } from './steps/bindings';

const ARITHMETIC = /^(?:\+|-|\*|\/|%|\*\*)$/;
/** Functions of Math that give NaN for NaN, and Infinity for Infinity. */
const KEEPS = /^(?:abs|floor|ceil|round|trunc|sign|max|min|sqrt|log)$/;

/** Array methods that give an array of the same items, and those that give one of them. */
const SAME = /^(?:filter|slice|sort|reverse|concat|toSorted|toReversed)$/;
const ONE = /^(?:at|find|findLast|pop|shift)$/;
/** Array methods that call a function with each item. */
const WALKS = /^(?:map|filter|find|findLast|findIndex|some|every|forEach|flatMap)$/;

/** Stands for the items of an array, as a place that numbers come from. */
interface Items {
	readonly type: 'Items';
	readonly of: B.Node;
}

const isText = (e: B.Node): boolean => /^(?:StringLiteral|TemplateLiteral)$/.test(plain(e).type);

export const isArithmetic = (e: B.Node): e is B.BinaryExpression =>
	e.type === 'BinaryExpression' &&
	ARITHMETIC.test(e.operator) &&
	!(e.operator === '+' && (isText(e.left) || isText(e.right)));

export class NumberFlow extends NameIndex {
	private readonly items = new Map<B.Node, B.Node>();
	/** The calls of array methods that run a function with each item. */
	private readonly walks = new Map<B.Node, B.CallExpression[]>();

	constructor(project: Project) {
		super(project);
		for (const c of [...this.calls.values()]) {
			const walked = this.walker(c);
			if (walked) this.walks.set(walked, [...(this.walks.get(walked) ?? []), c]);
		}
	}

	/** The function that made each item of an array: `xs.map(f)`. */
	makerOf(items: B.Node): B.Function | null {
		const array = (items as unknown as Items).of;
		return array?.type === 'CallExpression' && this.methodOf(array) === 'map'
			? this.walker(array)
			: null;
	}

	/** Whether an expression is what a pattern finds in a text: all of it, and then its groups. */
	isMatch(node: B.Node, depth = 0): boolean {
		const e = plain(node);
		if (e.type === 'LogicalExpression') return this.isMatch(e.left, depth);
		if (e.type === 'Identifier') {
			const b = depth < 3 ? this.binding(e) : null;
			const init = b?.node.type === 'VariableDeclarator' ? b.node.init : null;
			return !!init && this.isMatch(init, depth + 1);
		}
		if (e.type !== 'CallExpression' && e.type !== 'OptionalCallExpression') return false;
		const name = this.methodOf(e as B.CallExpression);
		return name === 'exec' || (name === 'match' && !this.isEvery(e.arguments[0]));
	}

	/** Whether a pattern finds every match, which has no groups: `/x/g`. */
	private isEvery(node: B.Node | undefined): boolean {
		const e = node && plain(node);
		const b = e?.type === 'Identifier' ? this.binding(e) : null;
		const at = b?.node.type === 'VariableDeclarator' && b.node.init ? plain(b.node.init) : e;
		return at?.type === 'RegExpLiteral' && at.flags.includes('g');
	}

	/** The items of an array, as a node of their own. */
	private itemsOf(array: B.Node): B.Node {
		const at = plain(array);
		const known = this.items.get(at);
		if (known) return known;
		const made = { type: 'Items', of: at } as unknown as B.Node;
		this.items.set(at, made);
		return made;
	}

	/** The name of a method called, when no class of the program has it. */
	private methodOf(e: B.CallExpression): string | null {
		const c = plain(e.callee);
		if (c.type !== 'MemberExpression' && c.type !== 'OptionalMemberExpression') return null;
		const name = nameOf(c.property, c.computed);
		return name && !this.methods.has(name) ? name : null;
	}

	/** The function an array method runs with each item. */
	walker(e: B.CallExpression): B.Function | null {
		const name = this.methodOf(e);
		const f = e.arguments[0] && plain(e.arguments[0]);
		if (!f || !name || !(WALKS.test(name) || name === 'reduce')) return null;
		if (isFunction(f)) return f;
		const b = f.type === 'Identifier' ? this.binding(f) : null;
		return b && this.functionOf(b);
	}

	private receiver(e: B.CallExpression): B.Node {
		return (plain(e.callee) as B.MemberExpression).object;
	}

	/** Where the items of an array come from. */
	private itemSources(array: B.Node): B.Node[] {
		switch (array.type) {
			case 'ArrayExpression':
				return array.elements.flatMap((e) =>
					e?.type === 'SpreadElement' ? this.itemsOf(e.argument) : (e ?? []),
				);
			case 'CallExpression': {
				const name = this.methodOf(array) ?? '';
				if (SAME.test(name)) return [this.itemsOf(this.receiver(array))];
				const f = name === 'map' ? this.walker(array) : this.target(array);
				if (!f) return [];
				return name === 'map' ? this.results(f) : this.results(f).map((r) => this.itemsOf(r));
			}
			case 'Identifier': {
				const b = this.binding(array);
				if (!b) return [];
				const pushed = b.uses.flatMap((u) => {
					const c = u.parent.type === 'MemberExpression' && this.calls.get(u.parent);
					return c && this.methodOf(c) === 'push' ? c.arguments : [];
				});
				const put = b.uses.flatMap((u) => {
					const s = u.parent.type === 'MemberExpression' && this.stores.get(u.parent);
					return s && u.parent.type === 'MemberExpression' && u.parent.computed ? s : [];
				});
				return [...this.into(b).map((v) => this.itemsOf(v)), ...pushed, ...put];
			}
			case 'MemberExpression':
				return this.sources(array).map((v) => this.itemsOf(v));
			default:
				return [];
		}
	}

	/** What a variable or parameter gets: values, and the assignments that change what it has. */
	private into(b: Binding): B.Node[] {
		const stored = b.uses.flatMap((u) => (u.write && this.stores.get(u.id)) || []);
		const first: B.Node[] = [];
		if (b.node.type === 'VariableDeclarator') {
			if (b.node.id.type === 'Identifier' && b.node.init) first.push(b.node.init);
			first.push(...this.taken(b.node, b.name));
			const looped = this.loops.get(b.node);
			if (looped && b.node.id.type === 'Identifier') first.push(this.itemsOf(looped));
		} else if (b.kind === 'parameter' && b.fn && isFunction(b.fn)) {
			const at = b.fn.params.findIndex((p) => this.nameIn(p) === b.name);
			const p = b.fn.params[at];
			if (p?.type === 'AssignmentPattern') first.push(p.right);
			if (at >= 0) first.push(...this.callsOf(b.fn).flatMap((c) => c.arguments[at] ?? []));
			for (const c of this.walks.get(b.fn) ?? []) {
				const folds = this.methodOf(c) === 'reduce';
				if (at === (folds ? 1 : 0)) first.push(this.itemsOf(this.receiver(c)));
				if (folds && at === 0) first.push(...c.arguments.slice(1), ...this.results(b.fn));
			}
		}
		return [...first, ...stored];
	}

	/** What a name in a pattern gets: `const [a, b = NaN] = xs` and `const { rate = 0 } = o`. */
	private taken({ id, init }: B.VariableDeclarator, name: string): B.Node[] {
		const given = (p: B.Node, from: readonly B.Node[]): B.Node[] =>
			this.nameIn(p) !== name
				? []
				: p.type === 'AssignmentPattern'
					? [...from, p.right]
					: [...from];
		if (id.type === 'ArrayPattern' && init)
			return id.elements.flatMap((p) => (p ? given(p, [this.itemsOf(init)]) : []));
		if (id.type !== 'ObjectPattern') return [];
		return id.properties.flatMap((p) =>
			p.type === 'ObjectProperty'
				? given(p.value, this.given.get(nameOf(p.key, p.computed) ?? '') ?? [])
				: [],
		);
	}

	private nameIn(p: B.Node): string | null {
		return p.type === 'AssignmentPattern' ? nameOf(p.left) : nameOf(p);
	}

	/** Whether a value is a BigInt, which has no NaN. */
	isBig(e: B.Node): boolean {
		const all = new Set([plain(e)]);
		for (const at of all) {
			if (at.type === 'BigIntLiteral') return true;
			if (at.type === 'CallExpression') {
				if (this.isGlobal(at.callee, 'BigInt')) return true;
				if (this.gives(this.target(at)?.returnType)) return true;
			}
			if (at.type === 'Identifier') {
				const node = this.binding(at)?.node;
				const own = node?.type === 'VariableDeclarator' ? node.id : node;
				if (this.gives((own as B.Identifier | undefined)?.typeAnnotation)) return true;
			}
			for (const s of this.sources(at)) all.add(plain(s));
		}
		return false;
	}

	private gives(t: B.Node | null | undefined): boolean {
		return t?.type === 'TSTypeAnnotation' && t.typeAnnotation.type === 'TSBigIntKeyword';
	}

	/** Where the value of an expression comes from, when it is a number. */
	sources(node: B.Node): B.Node[] {
		if ((node.type as string) === 'Items') return this.itemSources((node as unknown as Items).of);
		const e = plain(node);
		if (isArithmetic(e)) return [e.left, e.right];
		switch (e.type) {
			case 'UnaryExpression':
				return /^[-+]$/.test(e.operator) ? [e.argument] : [];
			case 'ConditionalExpression':
				return [e.consequent, e.alternate];
			case 'LogicalExpression':
				// What `||` tests never comes out as NaN.
				return e.operator === '||' ? [e.right] : [e.left, e.right];
			case 'AssignmentExpression':
				return e.operator === '=' ? [e.right] : [e.left, e.right];
			case 'AwaitExpression':
				return [e.argument];
			case 'Identifier': {
				const b = this.binding(e);
				return b ? this.into(b) : [];
			}
			case 'MemberExpression':
			case 'OptionalMemberExpression': {
				if (e.computed && e.property.type !== 'StringLiteral') return [this.itemsOf(e.object)];
				const name = nameOf(e.property, e.computed) ?? '';
				const getter = this.getter(name);
				return [...(this.given.get(name) ?? []), ...(getter ? this.results(getter) : [])];
			}
			case 'CallExpression': {
				if (KEEPS.test(this.mathOf(e) ?? '')) return e.arguments;
				const method = this.methodOf(e) ?? '';
				if (ONE.test(method)) return [this.itemsOf(this.receiver(e))];
				if (method === 'reduce') {
					const by = this.walker(e);
					return [...e.arguments.slice(1), ...(by ? this.results(by) : [])];
				}
				const f = this.target(e);
				return f ? this.results(f) : [];
			}
			case 'SpreadElement':
				return [this.itemsOf(e.argument)];
			default:
				return [];
		}
	}
}
