// Copies of objects, `{ ...defaults }` and `Object.assign({}, defaults)`: a copy has the very
// arrays of the object it was made from.
import type * as B from '@babel/types';
import { nameOf } from '../desugar/name-index';
import { find } from '../desugar/rewrite';
import { plain } from './events';
import type { Value } from './heap';
import type { Shape } from '../vba-types';
import { PlaceReader } from './places';

/** Reads the fields that a copy of an object gets. */
export abstract class CopyReader extends PlaceReader {
	/** By object: its fields, as the type of what it was read from tells them. */
	private readonly shapes = new Map<string, Shape>();

	/** Notes the fields of the objects that a variable holds, for where a parameter has them. */
	protected named(e: B.Node, held: Value): void {
		const fresh = [...held].filter((n) => !this.shapes.has(n) && this.open.has(n));
		if (!fresh.length) return;
		const shape = this.model.types.of(e)?.shape;
		if (shape?.names.length) for (const n of fresh) this.shapes.set(n, shape);
	}

	/** What an object may be, from the object it is in: `a[key]` has no type of its own. */
	private shapesOf(node: string): readonly Shape[] {
		const known = this.shapes.get(node);
		if (known) return [known];
		const at = Math.max(...['.k:', '.x:', '.*'].map((step) => node.lastIndexOf(step)));
		if (at < 0) return [];
		const key = node.startsWith('.k:', at) ? node.slice(at + 3) : null;
		return this.shapesOf(node.slice(0, at)).flatMap((s) =>
			(key === null ? s.names : [key]).flatMap((name) => s.field(name)?.type?.shape ?? []),
		);
	}

	/** The fields that a copy of `e` gets, and what they hold. */
	protected copied(e: B.Node, from: Value): [string, Value][] {
		const own = this.model.types.of(e)?.shape?.names ?? [];
		const out: [string, Value][] = [];
		for (const node of from) {
			const steps = new Set(this.s.items.get(node)?.keys() ?? []);
			for (const n of [...own, ...this.shapesOf(node).flatMap((s) => s.names)]) steps.add(`k:${n}`);
			for (const step of steps) out.push([step, this.read(new Set([node]), step, null)]);
		}
		return out;
	}

	/**
	 * What the result of a function that calls itself has of the objects it is given: the fields of
	 * those it copies, `{ ...a }`, but for the ones that it stores something else in.
	 */
	protected copiedAgain(
		fn: B.Function,
		args: readonly B.Node[],
		given: readonly Value[],
	): [string, Value][] {
		const copies = find(fn.body, isCopy);
		const from = new Set(
			copies.flatMap((c) =>
				(c.type === 'SpreadElement' ? [c.argument] : c.arguments.slice(1)).map((e) =>
					nameOf(plain(e)),
				),
			),
		);
		if (!from.size) return [];
		const stored = new Set<string>();
		for (const n of find(fn.body, (_): _ is B.Node => true)) {
			if (n.type === 'ObjectProperty' && !n.computed) stored.add(`k:${nameOf(n.key)}`);
			if (n.type === 'AssignmentExpression' && n.left.type === 'MemberExpression')
				if (!n.left.computed) stored.add(`k:${nameOf(n.left.property)}`);
		}
		return fn.params.flatMap((p, i) => {
			const name = nameOf(p);
			const [arg, value] = [args[i], given[i]];
			if (!name || !from.has(name) || !arg || !value) return [];
			return this.copied(arg, value).filter(([step]) => !stored.has(step));
		});
	}
}

/** `...a` in an object, or `Object.assign({}, a)`. */
function isCopy(n: B.Node): n is B.SpreadElement | B.CallExpression {
	if (n.type === 'SpreadElement') return plain(n.argument).type === 'Identifier';
	return (
		n.type === 'CallExpression' &&
		n.callee.type === 'MemberExpression' &&
		nameOf(n.callee.object) === 'Object' &&
		nameOf(n.callee.property) === 'assign'
	);
}
