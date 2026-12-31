// Loops whose end changes while they run: `for (let i = 0; i < queue.length; i++) queue.push(...)`.
// VBA works out the end of a `For` once, so such a loop is marked and written as `Do While`.
import type * as B from '@babel/types';
import { plain } from './array-changes';
import { find, type Made } from './desugar/rewrite';
import type { Binding } from './desugar/steps/bindings';
import type { Parents } from './parents';
import type { StaticTypes } from './static-types';

type Loop = B.ForStatement & Made;

/** Methods that change how many items there are. */
const RESIZES = /^(?:push|pop|shift|unshift|splice|set|add|delete|clear)$/;

interface Move {
	readonly key: string;
	readonly node: B.Node;
}

export class MovingEnds {
	private readonly ids = new Map<Binding, string>();
	private readonly methods = new Set<string>();
	private readonly moves: Move[] = [];

	constructor(
		private readonly types: StaticTypes,
		private readonly parents: Parents,
		private readonly programs: readonly B.Program[],
	) {
		for (const p of programs)
			for (const n of find(p, (x): x is B.Node => !!x)) {
				if (/^(?:Class|Object)(?:Method|Property)$/.test(n.type)) {
					const { key } = n as B.ClassMethod;
					if (key.type === 'Identifier') this.methods.add(key.name);
				}
				const key = this.changed(n);
				if (key !== null) this.moves.push({ key, node: n });
			}
	}

	run(): void {
		for (const p of this.programs)
			for (const loop of find(p, (n): n is Loop => n.type === 'ForStatement'))
				if (loop.test?.type === 'BinaryExpression' && this.isMoving(loop, loop.test.right))
					loop.moves = true;
	}

	private isMoving(loop: Loop, end: B.Node): boolean {
		if (find(end, (n): n is B.CallExpression => this.isOwnCall(n)).length) return true;
		const keys = new Set<string>();
		for (const n of find(end, (x): x is B.Node => !!x)) {
			const key = /^(?:Identifier|MemberExpression)$/.test(n.type) ? this.keyOf(n) : null;
			if (key !== null) keys.add(key);
		}
		const calls = find(loop.body, (n): n is B.CallExpression => this.isOwnCall(n));
		const home = this.parents.functionOf(loop);
		return (
			calls.some((c) => this.givesAway(c, keys)) ||
			this.moves.some(
				({ key, node }) =>
					keys.has(key) &&
					(this.parents.isInside(node, loop.body) ||
						(calls.length > 0 && this.parents.functionOf(node) !== home)),
			)
		);
	}

	/** A place as a text: a variable, or a field by its name; `[]` for each index. */
	private keyOf(at: B.Node): string | null {
		const e = plain(at);
		if (e.type === 'Identifier') {
			const b = this.types.binding(e);
			if (!b) return null;
			if (!this.ids.has(b)) this.ids.set(b, `#${this.ids.size}`);
			return this.ids.get(b) ?? null;
		}
		if (e.type !== 'MemberExpression') return null;
		if (!e.computed) return e.property.type === 'Identifier' ? `.${e.property.name}` : null;
		const from = this.keyOf(e.object);
		return from && `${from}[]`;
	}

	/** The place whose value or length a node changes. */
	private changed(n: B.Node): string | null {
		if (n.type === 'UpdateExpression') return this.keyOf(n.argument);
		if (n.type === 'AssignmentExpression') {
			const left = plain(n.left);
			if (left.type !== 'MemberExpression') return this.keyOf(left);
			const isLength = left.property.type === 'Identifier' && left.property.name === 'length';
			if ((isLength && !left.computed) || (left as Made).grows) return this.keyOf(left.object);
			return this.keyOf(left);
		}
		if (n.type !== 'CallExpression' || n.callee.type !== 'MemberExpression') return null;
		const { object, property, computed } = n.callee;
		return !computed && property.type === 'Identifier' && RESIZES.test(property.name)
			? this.keyOf(object)
			: null;
	}

	/** Whether a call runs code of the program. */
	private isOwnCall(n: B.Node): n is B.CallExpression {
		if (n.type !== 'CallExpression') return false;
		const c = plain(n.callee);
		if (c.type === 'Identifier') return !!this.types.binding(c);
		if (c.type !== 'MemberExpression') return true;
		return c.property.type === 'Identifier' && this.methods.has(c.property.name);
	}

	/** Whether a call gets the array and changes its length. */
	private givesAway(
		{ callee, arguments: args }: B.CallExpression,
		keys: ReadonlySet<string>,
	): boolean {
		const b = this.types.binding(callee);
		if (b?.kind !== 'function') return false;
		const { params } = b.node as B.FunctionDeclaration;
		return args.some((a, i) => {
			const [key, p] = [this.keyOf(a), params[i]];
			const own = p && this.keyOf(p.type === 'AssignmentPattern' ? p.left : p);
			return key !== null && keys.has(key) && !!own && this.moves.some((m) => m.key === own);
		});
	}
}
