// `states: { on: { entry(c) { c.log(this.name); } } }` and `const f = states[s].entry; f.call(api, c)`:
// a method that is called with another object than the one it stands in. What it says `this` of is
// that object, so it is a function that takes its `this` from the call (loose-this.ts).
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import { isSame } from './expression-places';
import type { Project } from './files';
import { isMember, memberName, type Access } from './methods';
import { find, keyName } from './rewrite';
import { Bindings } from './steps/bindings';

const isCall = (n: B.Node): n is B.CallExpression | B.OptionalCallExpression =>
	n.type === 'CallExpression' || n.type === 'OptionalCallExpression';

/** The members an expression gives: `o.entry`, `o.entry || idle`, and what a variable got so. */
function given(e: B.Node | null | undefined, known: Bindings, depth = 0): Access[] {
	const v = e ? plain(e) : null;
	if (!v || depth > 3) return [];
	if (isMember(v)) return [v];
	if (v.type === 'LogicalExpression')
		return [v.left, v.right].flatMap((x) => given(x, known, depth + 1));
	if (v.type === 'ConditionalExpression')
		return [v.consequent, v.alternate].flatMap((x) => given(x, known, depth + 1));
	const from = v.type === 'Identifier' ? known.of(v) : undefined;
	if (from?.node.type !== 'VariableDeclarator') return [];
	const later = from.uses.flatMap(({ id, parent }) =>
		parent.type === 'AssignmentExpression' && parent.left === id ? [parent.right] : [],
	);
	return [from.node.init, ...later].flatMap((x) => given(x, known, depth + 1));
}

/** Methods of lists that take the `this` of the function they are given. */
export const WALKS =
	/^(?:forEach|map|filter|some|every|find|findIndex|findLast|findLastIndex|flatMap)$/;

/** The function and its `this` in `f.call(to)`, `f.bind(to)` and `list.map(f, to)`. */
export function lending(
	n: B.CallExpression | B.OptionalCallExpression,
): { readonly f: B.Expression; readonly to: B.Expression } | null {
	const name = isMember(n.callee) ? memberName(n.callee) : null;
	const [first, second] = n.arguments as (B.Expression | undefined)[];
	if (name === null || !first) return null;
	if (/^(?:call|apply|bind)$/.test(name)) return { f: (n.callee as Access).object, to: first };
	// (A number is no `this`: `tree.map(f, depth + 1)` calls a method of the program.)
	const isObject = !!second && !/^(?:Binary|Update|NumericLiteral|Unary)/.test(second.type);
	return WALKS.test(name) && isObject && n.arguments.length === 2 ? { f: first, to: second } : null;
}

/** The names of members that a call gives another `this`. */
function lentNames(project: Project): Set<string> {
	const out = new Set<string>();
	for (const { program } of project.files) {
		const lent = find(program, isCall).flatMap((c) => lending(c) ?? []);
		if (!lent.length) continue;
		const known = new Bindings(program);
		for (const { f, to } of lent) {
			if (to.type === 'NullLiteral') continue;
			for (const m of given(f, known)) {
				const name = memberName(m);
				if (name !== null && !isSame(plain(m.object), plain(to))) out.add(name);
			}
		}
	}
	return out;
}

/** `{ entry(c) { ... } }` as `{ entry: function (c) { ... } }`. */
export function asFunction(p: B.ObjectMethod): B.Node {
	const { params, body, async, returnType, loc } = p;
	const f = { type: 'FunctionExpression', id: null, params, body, async, returnType, loc };
	Object.assign(p, { type: 'ObjectProperty', value: f, shorthand: false });
	for (const key of ['params', 'body', 'kind', 'method']) Reflect.deleteProperty(p, key);
	return f as unknown as B.Node;
}

export interface Lent {
	readonly functions: ReadonlySet<B.Node>;
	/** The names they stand under: `o.entry(c)` hands over `o`. */
	readonly names: ReadonlySet<string>;
}

/** Writes such methods of objects as functions. */
export function lentMethods(project: Project, saysThis: (f: B.Node) => boolean): Lent {
	const names = lentNames(project);
	const functions = new Set<B.Node>();
	if (!names.size) return { functions, names };
	const written = new Map<string, (B.ObjectMethod | B.ObjectProperty)[]>();
	for (const { program } of project.files)
		for (const n of find(program, (_): _ is B.Node => true)) {
			const name = /^(?:Class|Object)(?:Private)?(?:Method|Property)$/.test(n.type)
				? keyName(n)
				: null;
			if (name !== null && names.has(name)) {
				const isPlain =
					(n.type === 'ObjectMethod' && n.kind === 'method' && !n.generator) ||
					n.type === 'ObjectProperty';
				// (A method of a class is called on its object.)
				if (isPlain) written.set(name, [...(written.get(name) ?? []), n]);
				else names.delete(name);
			}
			// (What replaces a method is replaced-methods.ts.)
			if (n.type === 'AssignmentExpression' && isMember(n.left))
				names.delete(memberName(n.left) ?? '');
			// What calls make the object that has it is not known twice.
			if (isCall(n) && isMember(n.callee) && find(n.callee.object, isCall).length)
				names.delete(memberName(n.callee) ?? '');
		}
	for (const name of names) {
		const all = written.get(name) ?? [];
		const says = all.some((p) => {
			const f = p.type === 'ObjectMethod' ? p : p.value;
			return (p.type === 'ObjectMethod' || f.type === 'FunctionExpression') && saysThis(f);
		});
		if (!says) names.delete(name);
		else for (const p of all) functions.add(p.type === 'ObjectMethod' ? asFunction(p) : p.value);
	}
	return { functions, names };
}
