// Which arrays of a hand-written program start without items, by where each array is held: a
// variable, or a field by its name, and how many indexes deep (`grid[y]` of `grid.push([])`).
import type * as B from '@babel/types';
import { plain } from './array-changes';
import { find, isFunction } from './desugar/rewrite';
import type { Binding } from './desugar/steps/bindings';
import type { StaticTypes } from './static-types';

interface Held {
	readonly by: Binding | string;
	readonly depth: number;
}

/** Deeper than this an item is taken as one of the last depth. */
const DEEPEST = 4;

export class Emptied {
	private readonly empty = new Set<string>();
	/** The length of the literals an array starts as. */
	private readonly lengths = new Map<string, number>();
	/** Where the array of a place goes too: to a parameter, or to another variable. */
	private readonly given = new Map<string, Set<string>>();
	private readonly ids = new Map<Binding, string>();

	constructor(
		private readonly types: StaticTypes,
		programs: readonly B.Program[],
	) {
		for (const p of programs) this.read(p, this.methods(programs));
		for (const from of [...this.empty]) this.flow(from);
	}

	/**
	 * Whether the array that an item is stored into may not have the item yet. `counted` tells that
	 * the index counts up to something else than the length of the array.
	 */
	isShort(n: B.MemberExpression | B.OptionalMemberExpression, counted: boolean): boolean {
		const at = this.key(this.held(n.object));
		if (at === null) return false;
		if (this.empty.has(at)) return true;
		const index = plain(n.property);
		const length = this.lengths.get(at);
		if (length === undefined) return false;
		return counted || (index.type === 'NumericLiteral' && index.value >= length);
	}

	private flow(from: string): void {
		for (const to of this.given.get(from) ?? [])
			if (!this.empty.has(to)) {
				this.empty.add(to);
				this.flow(to);
			}
	}

	private key(h: Held | null): string | null {
		if (!h) return null;
		const { by } = h;
		if (typeof by !== 'string' && !this.ids.has(by)) this.ids.set(by, `#${this.ids.size}`);
		return `${typeof by === 'string' ? `.${by}` : this.ids.get(by)}|${Math.min(h.depth, DEEPEST)}`;
	}

	private held(at: B.Node): Held | null {
		const e = plain(at);
		if (e.type === 'Identifier') {
			const by = this.types.binding(e);
			return by ? { by, depth: 0 } : null;
		}
		if (e.type === 'AssignmentExpression') return this.held(e.left);
		if (e.type !== 'MemberExpression') return null;
		if (!e.computed)
			return e.property.type === 'Identifier' ? { by: e.property.name, depth: 0 } : null;
		const from = this.held(e.object);
		return from && { by: from.by, depth: from.depth + 1 };
	}

	private methods(programs: readonly B.Program[]): Map<string, B.Function[]> {
		const out = new Map<string, B.Function[]>();
		for (const p of programs)
			for (const m of find(p, (n): n is B.ClassMethod => n.type === 'ClassMethod'))
				if (m.key.type === 'Identifier') out.set(m.key.name, [...(out.get(m.key.name) ?? []), m]);
		return out;
	}

	private read(program: B.Program, methods: ReadonlyMap<string, B.Function[]>): void {
		for (const n of find(program, (x): x is B.Node => !!x)) {
			switch (n.type) {
				case 'VariableDeclarator':
					this.note(this.held(n.id), n.init);
					break;
				case 'AssignmentPattern':
					this.note(this.held(n.left), n.right);
					break;
				case 'AssignmentExpression':
					this.store(n);
					break;
				case 'ClassProperty':
				case 'ObjectProperty':
					if (n.key.type === 'Identifier') this.note({ by: n.key.name, depth: 0 }, n.value);
					break;
				case 'CallExpression':
				case 'NewExpression':
					this.call(n, methods);
					break;
				default:
			}
		}
	}

	private store(n: B.AssignmentExpression): void {
		const left = plain(n.left);
		if (left.type === 'MemberExpression' && !left.computed && left.property.type === 'Identifier')
			if (left.property.name === 'length' && n.right.type === 'NumericLiteral') {
				const at = n.right.value === 0 && this.key(this.held(left.object));
				if (at) this.empty.add(at);
				return;
			}
		this.note(this.held(left), n.right);
	}

	private call(
		n: B.CallExpression | B.NewExpression,
		methods: ReadonlyMap<string, B.Function[]>,
	): void {
		const { callee } = n;
		let called: readonly B.Function[] = [];
		if (callee.type === 'Identifier') {
			const b = this.types.binding(callee);
			const init = b?.node.type === 'VariableDeclarator' ? b.node.init : b?.node;
			if (init && isFunction(init)) called = [init];
			if (init?.type === 'ClassDeclaration')
				called = init.body.body.filter(
					(m): m is B.ClassMethod => m.type === 'ClassMethod' && m.kind === 'constructor',
				);
		} else if (callee.type === 'MemberExpression' && callee.property.type === 'Identifier') {
			const { name } = callee.property;
			if (name === 'push' || name === 'unshift') {
				const list = this.held(callee.object);
				if (list) for (const a of n.arguments) this.note({ ...list, depth: list.depth + 1 }, a);
				return;
			}
			called = methods.get(name) ?? [];
		}
		for (const f of called)
			f.params.forEach((p, i) => {
				const own = p.type === 'TSParameterProperty' ? p.parameter : p;
				const id = own.type === 'AssignmentPattern' ? own.left : own;
				if (id.type !== 'Identifier') return;
				this.note(this.held(id), n.arguments[i]);
				if (p.type === 'TSParameterProperty') this.note({ by: id.name, depth: 0 }, n.arguments[i]);
			});
	}

	/** What a place is given. */
	private note(to: Held | null, value: B.Node | null | undefined): void {
		const at = this.key(to);
		if (!to || at === null || !value) return;
		const e = plain(value);
		const inside = { ...to, depth: to.depth + 1 };
		switch (e.type) {
			case 'ArrayExpression':
				if (!e.elements.length) this.empty.add(at);
				else if (!e.elements.some((x) => x?.type === 'SpreadElement'))
					this.lengths.set(at, Math.min(this.lengths.get(at) ?? Infinity, e.elements.length));
				for (const x of e.elements) this.note(inside, x);
				return;
			case 'ConditionalExpression':
				this.note(to, e.consequent);
				this.note(to, e.alternate);
				return;
			case 'LogicalExpression':
				this.note(to, e.left);
				this.note(to, e.right);
				return;
			case 'NewExpression':
				if (e.callee.type === 'Identifier' && e.callee.name === 'Array' && !e.arguments.length)
					this.empty.add(at);
				return;
			case 'CallExpression': {
				// `Array.from({ length: n }, () => [])`, `xs.map(() => [])`
				const made = e.arguments.find(
					(a) => a.type === 'ArrowFunctionExpression' && a.body.type !== 'BlockStatement',
				);
				if (made) this.note(inside, (made as B.ArrowFunctionExpression).body);
				return;
			}
			case 'Identifier':
			case 'MemberExpression': {
				const from = this.key(this.held(e));
				if (from === null || from === at) return;
				this.given.set(from, (this.given.get(from) ?? new Set()).add(at));
				return;
			}
			default:
		}
	}
}
