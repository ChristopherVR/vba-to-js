// `function add(x, out) { out = out || []; ... }` is how older JavaScript gives a parameter its
// default: `function add(x, out = [])`. Written so, a function that hands the list on to itself
// changes one list, as a parameter with a default does.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import type { Project } from './files';
import { find, isFunction, keyName, type Made } from './rewrite';
import { lengthOf } from './function-details';
import { Bindings } from './steps/bindings';

const named = (n: B.Node | null | undefined, name: string): boolean =>
	!!n && plain(n).type === 'Identifier' && (plain(n) as B.Identifier).name === name;

const isNothing = (n: B.Node): boolean =>
	n.type === 'NullLiteral' || named(n, 'undefined') || (n.type === 'UnaryExpression' && isVoid(n));

const isVoid = (n: B.UnaryExpression): boolean => n.operator === 'void';

/** A new list: what a function that is given none starts with. */
const isList = (n: B.Node | null | undefined): n is B.ArrayExpression =>
	!!n && plain(n).type === 'ArrayExpression';

/** `p || []`, `p ?? []`, `p === undefined ? [] : p`: the list, for the parameter `p`. */
function otherwise(node: B.Node, p: string): B.Expression | null {
	const e = plain(node);
	if (e.type === 'LogicalExpression' && e.operator !== '&&' && named(e.left, p))
		return isList(e.right) ? e.right : null;
	if (e.type !== 'ConditionalExpression') return null;
	const without = isWithout(e.test, p);
	if (without === null) return null;
	const [none, given] = without ? [e.consequent, e.alternate] : [e.alternate, e.consequent];
	return isList(none) && named(given, p) ? none : null;
}

/** Whether a test is true where there is no `p` (false: where there is one); null for another test. */
function isWithout(node: B.Node, p: string): boolean | null {
	const t = plain(node);
	if (named(t, p)) return false;
	if (t.type === 'UnaryExpression' && t.operator === '!') return named(t.argument, p) ? true : null;
	if (t.type !== 'BinaryExpression') return null;
	const sides = [t.left, t.right];
	const isType = sides.some(
		(s) => s.type === 'UnaryExpression' && s.operator === 'typeof' && named(s.argument, p),
	);
	const isAbsent = isType
		? sides.some((s) => s.type === 'StringLiteral' && s.value === 'undefined')
		: sides.some((s) => named(s, p)) && sides.some(isNothing);
	if (!isAbsent) return null;
	return /^===?$/.test(t.operator) ? true : /^!==?$/.test(t.operator) ? false : null;
}

interface Default {
	readonly list: B.Expression;
	/** The name that the function goes on with. */
	readonly name: string;
}

/** What a statement gives the parameter `p` where it has none. */
function defaultIn(s: B.Statement, p: string): Default | null {
	if (s.type === 'VariableDeclaration' && s.declarations.length === 1) {
		const [d] = s.declarations;
		const list = d?.init ? otherwise(d.init, p) : null;
		return list && d?.id.type === 'Identifier' ? { list, name: d.id.name } : null;
	}
	if (s.type === 'IfStatement') {
		if (s.alternate || isWithout(s.test, p) !== true) return null;
		const { consequent: c } = s;
		const only = c.type === 'BlockStatement' ? (c.body.length === 1 ? c.body[0] : null) : c;
		const e = only?.type === 'ExpressionStatement' ? plain(only.expression) : null;
		if (e?.type !== 'AssignmentExpression' || e.operator !== '=') return null;
		return named(e.left, p) && isList(e.right) ? { list: e.right, name: p } : null;
	}
	const e = s.type === 'ExpressionStatement' ? plain(s.expression) : null;
	if (e?.type !== 'AssignmentExpression' || !named(e.left, p)) return null;
	const list =
		e.operator === '='
			? otherwise(e.right, p)
			: /^(?:\|\||\?\?)=$/.test(e.operator)
				? e.right
				: null;
	return isList(list) ? { list, name: p } : null;
}

/** Whether the program hands `null` to a function of that name at a place. */
function takesNull(project: Project, name: string | null, at: number): boolean {
	return project.files.some(({ program }) =>
		find(program, (n): n is B.CallExpression => n.type === 'CallExpression').some((c) => {
			const { callee } = c;
			const own =
				callee.type === 'MemberExpression'
					? keyName({ key: callee.property, computed: callee.computed } as B.Node)
					: callee.type === 'Identifier'
						? callee.name
						: null;
			if (name !== null && own !== name) return false;
			return /^(?:Null|Boolean|Numeric)Literal$/.test(c.arguments[at]?.type ?? '');
		}),
	);
}

const mentions = (root: B.Node, name: string): boolean =>
	find(root, (n): n is B.Identifier => named(n, name)).length > 0;

export function defaultParameters(project: Project): void {
	for (const { program, untyped } of project.files) {
		const names = new Map<B.Node, string>();
		for (const n of find(program, (_): _ is B.Node => true)) {
			if (n.type === 'VariableDeclarator' && n.init && n.id.type === 'Identifier')
				names.set(plain(n.init), n.id.name);
			if (n.type === 'AssignmentExpression' && n.left.type === 'MemberExpression') {
				const { property: key, computed } = n.left;
				names.set(plain(n.right), keyName({ key, computed } as B.Node) ?? '');
			}
			if (n.type === 'ObjectProperty') names.set(plain(n.value), keyName(n) ?? '');
		}
		let bindings: Bindings | null = null;
		for (const f of find(program, isFunction)) {
			if (f.body.type !== 'BlockStatement') continue;
			const { body } = f.body;
			const own = 'id' in f && f.id ? f.id.name : 'key' in f ? keyName(f) : names.get(f);
			for (const [at, p] of f.params.entries()) {
				if (p.type !== 'Identifier' || !(untyped || p.optional)) continue;
				// (What stands before says nothing of the parameter, so a new list can come first.)
				const first = body.findIndex((s) => mentions(s, p.name));
				const found = first < 0 ? null : defaultIn(body[first] as B.Statement, p.name);
				if (!found || takesNull(project, own ?? null, at)) continue;
				if (found.name !== p.name) {
					// (`const all = out || [];` where nothing else asks for `out`.)
					bindings ??= new Bindings(program);
					if (bindings.of(p)?.uses.length !== 1) continue;
				}
				(f as Made).takes ??= lengthOf(f.params);
				const left = { ...p, name: found.name, optional: null } as B.Identifier;
				f.params[at] = {
					...{ type: 'AssignmentPattern', left, right: found.list, loc: p.loc },
				} as B.AssignmentPattern;
				body.splice(first, 1);
			}
		}
	}
}
