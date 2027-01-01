// `(m.get(k) ?? m.set(k, []).get(k)!).push(x)` and `(o[k] || (o[k] = [])).push(x)`: VBA changes an array
// only where it is held. A place that is filled where it is empty is named before it is changed:
// `if (m.get(k) == null) m.set(k, []);` and then `m.get(k)!.push(x)`, or `(o[k] ??= []).push(x)`.
import type * as B from '@babel/types';
import type { Project } from './files';
import { copyOf, find, isFunction, rewrite } from './rewrite';

const WRAPPED = /^(?:ParenthesizedExpression|TS(?:As|NonNull|Satisfies)Expression)$/;

const plain = (e: B.Node): B.Node =>
	WRAPPED.test(e.type) ? plain((e as B.ParenthesizedExpression).expression) : e;

/**
 * An expression that can be written twice: `key`, `this.rows`, `row.id`, `'a'`, and `keyOf(x)`, which
 * the TypeScript calls more than once too.
 */
export function isPath(e: B.Node | null | undefined): boolean {
	const p = e && plain(e);
	if (!p) return false;
	if (/^(?:Identifier|ThisExpression|StringLiteral|NumericLiteral|BooleanLiteral)$/.test(p.type))
		return true;
	if (p.type === 'CallExpression') return isPath(p.callee) && p.arguments.every(isPath);
	return p.type === 'MemberExpression' && isPath(p.object) && (!p.computed || isPath(p.property));
}

/** Whether two paths are written alike. */
export function alike(a: B.Node, b: B.Node): boolean {
	const [p, q] = [plain(a), plain(b)];
	if (p.type !== q.type) return false;
	if (p.type === 'MemberExpression' && q.type === 'MemberExpression')
		return p.computed === q.computed && alike(p.object, q.object) && alike(p.property, q.property);
	if (p.type === 'CallExpression' && q.type === 'CallExpression')
		return (
			alike(p.callee, q.callee) &&
			p.arguments.length === q.arguments.length &&
			p.arguments.every((a, i) => alike(a, q.arguments[i] as B.Node))
		);
	if (p.type === 'Identifier') return p.name === (q as B.Identifier).name;
	return (
		p.type === 'ThisExpression' || (p as B.StringLiteral).value === (q as B.StringLiteral).value
	);
}

/** `m.name(...)` with `count` arguments. */
function method(
	e: B.Node,
	name: string,
	count: number,
): { on: B.Expression; args: B.Expression[] } | null {
	const c = plain(e);
	if (c.type !== 'CallExpression' || c.callee.type !== 'MemberExpression') return null;
	const { object, property, computed } = c.callee;
	if (computed || property.type !== 'Identifier' || property.name !== name) return null;
	if (c.arguments.length !== count || c.arguments.some((a) => a.type === 'SpreadElement'))
		return null;
	return { on: object as B.Expression, args: c.arguments as B.Expression[] };
}

/** `m.get(k) ?? m.set(k, value).get(k)`: the statement that fills the place. */
function filling(e: B.LogicalExpression): B.Statement | null {
	const read = method(e.left, 'get', 1);
	const again = method(e.right, 'get', 1);
	const store = again && method(again.on, 'set', 2);
	const [key] = read?.args ?? [];
	if (!read || !again || !store || !key || !isPath(read.on) || !isPath(key)) return null;
	if (!alike(read.on, store.on) || !alike(key, store.args[0] as B.Node)) return null;
	if (!alike(key, again.args[0] as B.Node)) return null;
	return {
		type: 'IfStatement',
		test: {
			type: 'BinaryExpression',
			operator: '==',
			left: copyOf(e.left),
			right: { type: 'NullLiteral' },
		},
		consequent: { type: 'ExpressionStatement', expression: again.on },
	} as B.IfStatement;
}

/** The `a ?? b` that a statement starts from: `(a ?? b).push(x)`, `(a ?? b)[i] = x`. */
function start(s: B.Statement): { holder: { object: B.Node }; of: B.LogicalExpression } | null {
	if (s.type !== 'ExpressionStatement') return null;
	const e = s.expression;
	let at: B.Node =
		e.type === 'AssignmentExpression' ? e.left : e.type === 'CallExpression' ? e.callee : e;
	for (;;) {
		at = plain(at);
		if (at.type === 'CallExpression') at = at.callee;
		if (at.type !== 'MemberExpression') return null;
		const object = plain(at.object);
		if (object.type === 'LogicalExpression' && object.operator !== '&&')
			return { holder: at, of: object };
		at = object;
	}
}

export function filledPlaces(project: Project): void {
	for (const { program } of project.files) {
		// `o[k] = o[k] || []` leaves what is there.
		rewrite(program, (n) => {
			if (n.type !== 'AssignmentExpression' || n.operator !== '=') return undefined;
			const right = plain(n.right);
			if (right.type !== 'LogicalExpression' || right.operator === '&&') return undefined;
			if (n.left.type !== 'MemberExpression' || !isPath(n.left)) return undefined;
			if (!alike(n.left, right.left)) return undefined;
			return { ...n, operator: `${right.operator}=`, right: right.right };
		});
		// `o[k] || (o[k] = [])`
		rewrite(program, (n) => {
			if (n.type !== 'LogicalExpression' || n.operator === '&&') return undefined;
			const right = plain(n.right);
			if (right.type !== 'AssignmentExpression' || right.operator !== '=') return undefined;
			if (right.left.type !== 'MemberExpression' || !isPath(n.left)) return undefined;
			if (!alike(n.left, right.left)) return undefined;
			return { ...right, operator: `${n.operator}=` };
		});
		// `xs.forEach((x) => (m.get(x) ?? ...).push(x))`
		for (const n of find(program, (c): c is B.CallExpression => c.type === 'CallExpression')) {
			const { callee, arguments: args } = n;
			const [fn] = args;
			if (callee.type !== 'MemberExpression' || callee.property.type !== 'Identifier') continue;
			if (callee.property.name !== 'forEach' || fn?.type !== 'ArrowFunctionExpression') continue;
			if (fn.body.type === 'BlockStatement' || isFunction(fn.body)) continue;
			const s = { type: 'ExpressionStatement', expression: fn.body } as B.ExpressionStatement;
			const at = start(s);
			if (at && filling(at.of))
				fn.body = {
					type: 'BlockStatement',
					body: [s],
					directives: [],
				} as unknown as B.BlockStatement;
		}
		const lists = find(
			program,
			(n): n is B.BlockStatement | B.Program | B.SwitchCase =>
				n.type === 'BlockStatement' || n.type === 'Program' || n.type === 'SwitchCase',
		);
		const filled = (s: B.Statement): B.Statement[] => {
			const at = start(s);
			const fill = at && filling(at.of);
			if (!at || !fill) return [s];
			at.holder.object = at.of.left;
			return [{ ...fill, loc: s.loc } as B.Statement, s];
		};
		for (const n of lists) {
			const body = n.type === 'SwitchCase' ? n.consequent : n.body;
			const made = body.flatMap(filled);
			if (made.length > body.length) body.splice(0, body.length, ...made);
		}
		// `for (const x of xs) (m.get(x) ?? ...).push(x);`
		rewrite(program, (n, parent, key) => {
			if (n.type !== 'ExpressionStatement' || !/^(?:body|consequent|alternate)$/.test(key ?? ''))
				return undefined;
			if (!parent || /^(?:BlockStatement|Program|SwitchCase)$/.test(parent.type)) return undefined;
			const body = filled(n);
			return body.length > 1
				? ({ type: 'BlockStatement', body, directives: [] } as unknown as B.BlockStatement)
				: undefined;
		});
	}
}
