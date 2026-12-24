// What running a piece of code can change, or show: whether a generator can run to its end before
// its first value is used without anyone being able to tell.
import type * as B from '@babel/types';
import type { HandFile } from '../files';
import { find, isFunction, isNode, keyName } from '../rewrite';
import type { Model } from './model';

export interface Effects {
	/** The variables and members it changes, by name, that are not its own. */
	readonly writes: ReadonlySet<string>;
	/** It calls something unknown, which can change anything. */
	readonly unknown: boolean;
	/** It writes output, or gives another result each time. */
	readonly shows: boolean;
}

const MUTATORS = new Set([
	...['push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin'],
	...['set', 'add', 'delete', 'clear', 'next', 'return', 'throw'],
]);
const PURE = new Set([
	...['String', 'Number', 'Boolean', 'parseInt', 'parseFloat', 'isNaN', 'isFinite', 'BigInt'],
	...['Array', 'Object', 'Map', 'Set', 'Error', 'RegExp', 'Math', 'JSON'],
]);

const isCall = (n: B.Node): n is B.CallExpression | B.NewExpression | B.OptionalCallExpression =>
	/^(?:Optional)?CallExpression$|^NewExpression$/.test(n.type);

export class EffectReader {
	private readonly known = new Map<B.Node, Effects>();

	constructor(private readonly model: Model) {}

	/** The effects of a node, those of the functions of the project that it calls included. */
	of(file: HandFile, root: B.Node): Effects {
		const known = this.known.get(root);
		if (known) return known;
		// A function that calls itself has no effect but those found on the way.
		this.known.set(root, { writes: new Set(), unknown: false, shows: false });
		const writes = new Set<string>();
		let unknown = false;
		let shows = false;
		const scope = this.model.scope(file);
		const inside = new Set<B.Node>(find(root, isNode));
		/** Whether a name is declared in `root` and holds a value made there. */
		const own = (id: B.Identifier): boolean => {
			const b = scope.of(id);
			return !!b && b.kind === 'variable' && inside.has(b.node);
		};
		const local = (id: B.Identifier): boolean => {
			const b = scope.of(id);
			return !!b && inside.has(b.node);
		};
		const change = (target: B.Node): void => {
			for (let n = target; ;) {
				if (n.type === 'Identifier') {
					if (n === target ? !local(n) : !own(n)) writes.add(n.name);
					return;
				}
				if (n.type === 'MemberExpression' || n.type === 'OptionalMemberExpression') {
					const { property } = n;
					if (rootIsOwn(n, own)) return;
					if (property.type === 'PrivateName') writes.add(property.id.name);
					else if (!n.computed && property.type === 'Identifier') writes.add(property.name);
					else {
						n = n.object;
						continue;
					}
					return;
				}
				if (n.type === 'ArrayPattern' || n.type === 'ObjectPattern') {
					for (const x of find(n, (i): i is B.Identifier => i.type === 'Identifier'))
						if (!local(x)) writes.add(x.name);
				}
				return;
			}
		};
		const add = (file2: HandFile, node: B.Node): void => {
			const e = this.of(file2, node);
			for (const w of e.writes) writes.add(w);
			unknown ||= e.unknown;
			shows ||= e.shows;
		};
		for (const n of inside) {
			if (n.type === 'AssignmentExpression') change(n.left);
			else if (n.type === 'UpdateExpression') change(n.argument);
			else if (n.type === 'UnaryExpression' && n.operator === 'delete') change(n.argument);
			else if (n.type === 'ImportExpression') unknown = true;
			if (!isCall(n)) continue;
			const { callee } = n;
			if (callee.type === 'Identifier') {
				const b = scope.of(callee);
				if (!b) {
					if (n.type === 'NewExpression' && callee.name === 'Date' && !n.arguments.length)
						shows = true;
					else if (!PURE.has(callee.name) && callee.name !== 'Date') unknown = true;
					continue;
				}
				const at = this.model.declaration(file, b);
				const node = at?.binding.node;
				const f = node?.type === 'VariableDeclarator' ? node.init : node;
				if (at && f && (isFunction(f) || f.type === 'ClassDeclaration')) add(at.file, f);
				else unknown = true;
			} else if (callee.type === 'MemberExpression' || callee.type === 'OptionalMemberExpression') {
				const name = callee.property.type === 'Identifier' ? callee.property.name : null;
				const base = callee.object.type === 'Identifier' ? callee.object.name : null;
				if (base === 'console') shows = true;
				if ((base === 'Math' && name === 'random') || (base === 'Date' && name === 'now'))
					shows = true;
				if (callee.computed || (name === null && callee.property.type !== 'PrivateName'))
					unknown = true;
				const key = name ?? keyOfPrivate(callee.property);
				const methods = this.model.classes.flatMap((c) =>
					c.node.body.body.filter((m) => keyName(m) === key).map((m) => ({ file: c.file, m })),
				);
				for (const { file: at, m } of methods) {
					if (isFunction(m)) add(at, m);
					else unknown = true;
				}
				if (!methods.length && name !== null && MUTATORS.has(name)) change(callee.object);
			} else if (!isFunction(callee) && callee.type !== 'Super') unknown = true;
		}
		const out = { writes, unknown, shows };
		this.known.set(root, out);
		return out;
	}

	/** The variables and members a function reads that are not its own. */
	reads(file: HandFile, f: B.Node): Set<string> {
		const scope = this.model.scope(file);
		const inside = new Set<B.Node>(find(f, isNode));
		const out = new Set<string>();
		for (const n of inside) {
			if (n.type === 'MemberExpression' && !n.computed) {
				if (n.property.type === 'Identifier') out.add(n.property.name);
				else if (n.property.type === 'PrivateName') out.add(n.property.id.name);
			}
			if (n.type !== 'Identifier') continue;
			const b = scope.of(n);
			if (b && !inside.has(b.node)) out.add(n.name);
		}
		return out;
	}
}

const keyOfPrivate = (n: B.Node): string | null => (n.type === 'PrivateName' ? n.id.name : null);

function rootIsOwn(n: B.Node, own: (id: B.Identifier) => boolean): boolean {
	let at = n;
	while (at.type === 'MemberExpression' || at.type === 'OptionalMemberExpression') at = at.object;
	return at.type === 'Identifier' && own(at);
}
