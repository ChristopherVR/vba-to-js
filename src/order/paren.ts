// What parentheses do to an object: `Show (item)` passes its value, the default member read once, as
// Excel does it, and error 438 when it has none. An expression declared as an object is read
// wherever it stands in parentheses; a Variant is read as an argument, except of a late-bound call.
import { forEachChild, type Expression } from 'vba-interpreter/lang';
import type { BoundProgram } from 'vba-interpreter/semantic';

type AnyNode = Parameters<typeof forEachChild>[0];

/** What can stand for an object: an operator or a literal cannot. */
const MAY_BE_OBJECT: ReadonlySet<string> = new Set([
	...['Name', 'Me', 'New', 'MemberAccess', 'DictionaryAccess', 'CallOrIndex'],
]);

const known = new WeakMap<BoundProgram, WeakSet<Expression>>();

/** Whether these parentheses read the default member of an object in them. */
export function readsValue(bound: BoundProgram, e: Expression): boolean {
	if (e.kind !== 'Paren') return false;
	let read = known.get(bound);
	if (!read) known.set(bound, (read = find(bound)));
	return read.has(e);
}

/** Whether what `e` has in parentheses, however many, is read so. */
export const givesValue = (bound: BoundProgram, e: Expression): boolean =>
	e.kind === 'Paren' && (readsValue(bound, e) || givesValue(bound, e.expression));

function find(bound: BoundProgram): WeakSet<Expression> {
	const out = new WeakSet<Expression>();
	const variants = new WeakSet<Expression>();
	// Excel compiles no member, loop or TypeOf over parentheses, and a With keeps the object.
	const places = new WeakSet<Expression>();
	const place = (e: Expression | null | undefined): void => void (e && places.add(e));
	const visit = (node: AnyNode): void => {
		const n = node as unknown as Record<string, Expression>;
		if (node.kind === 'MemberAccess' || node.kind === 'DictionaryAccess') place(n.object);
		else if (node.kind === 'ForEach') place(n.collection);
		else if (node.kind === 'With') place(n.object);
		else if (node.kind === 'TypeOf') place(n.expression);
		for (const e of early(bound, node)) variants.add(innermost(e));
		const e = node as Expression;
		if (e.kind === 'Paren' && MAY_BE_OBJECT.has(e.expression.kind)) {
			const { kind } = bound.typeOf(e.expression);
			if ((kind === 'object' && !places.has(e)) || (kind === 'variant' && variants.has(e)))
				out.add(e);
		}
	};
	const walk = (node: AnyNode): void => {
		visit(node);
		// Depth is bounded by the parser's nesting limit.
		forEachChild(node, walk);
	};
	for (const module of bound.modules) {
		if (module.basic) continue;
		for (const p of module.procedures) for (const s of p.declaration.body) walk(s);
	}
	return out;
}

/** The arguments in parentheses of a call that is not late-bound. */
function early(bound: BoundProgram, node: AnyNode): Expression[] {
	if (!('args' in node) || !Array.isArray(node.args)) return [];
	const inv = bound.invocation(node as Expression);
	const known = inv?.kind === 'call' || inv?.kind === 'library' || inv?.kind === 'declare';
	if (!known && !isCollection(bound, node)) return [];
	return node.args.flatMap((a) => (a?.value?.kind === 'Paren' ? [a.value as Expression] : []));
}

/** `list.Add (item)`, `list` declared `As Collection`. */
function isCollection(bound: BoundProgram, node: AnyNode): boolean {
	const { target, callee } = node as { target?: Expression; callee?: Expression };
	const called = callee ?? target;
	if (called?.kind !== 'MemberAccess' || !called.object) return false;
	const type = bound.typeOf(called.object);
	return type.kind === 'object' && type.className?.toLowerCase() === 'collection';
}

function innermost(e: Expression): Expression {
	return e.kind === 'Paren' && e.expression.kind === 'Paren' ? innermost(e.expression) : e;
}
