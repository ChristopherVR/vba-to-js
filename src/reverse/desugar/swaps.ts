// `[rows[i], rows[j]] = [rows[j], rows[i]]`: two items change places. Written as three stores, no
// array holds them on the way, and what shares an array can be told (aliases).
import type * as B from '@babel/types';
import type { Project } from './files';
import { alike, isPath } from './filled-places';
import { copyOf, find, id, rewrite, variable, type Made } from './rewrite';

const WRAPPED = /^(?:ParenthesizedExpression|TS(?:As|NonNull|Satisfies)Expression)$/;

const plain = (e: B.Node): B.Node =>
	WRAPPED.test(e.type) ? plain((e as B.ParenthesizedExpression).expression) : e;

/** An index that means the same after an item was stored: `i`, `i + 1`, `this.size - 1`. */
function isIndex(at: B.Node): boolean {
	const e = plain(at);
	if (e.type === 'BinaryExpression') return isIndex(e.left) && isIndex(e.right);
	if (e.type === 'MemberExpression') return !e.computed && isIndex(e.object);
	return /^(?:Identifier|ThisExpression|NumericLiteral|StringLiteral)$/.test(e.type);
}

/** `rows[i]` of a list that is named by a path. */
function isItem(e: B.Node | null | undefined): e is B.MemberExpression {
	if (e?.type !== 'MemberExpression' || !e.computed || !isIndex(e.property)) return false;
	const object = plain(e.object);
	return object.type === 'MemberExpression' && object.computed ? isItem(object) : isPath(object);
}

const isSame = (a: B.Node, b: B.Node): boolean => {
	const [p, q] = [plain(a), plain(b)];
	if (p.type === 'BinaryExpression' && q.type === 'BinaryExpression')
		return p.operator === q.operator && isSame(p.left, q.left) && isSame(p.right, q.right);
	if (p.type === 'MemberExpression' && q.type === 'MemberExpression')
		return (
			p.computed === q.computed && isSame(p.object, q.object) && isSame(p.property, q.property)
		);
	return alike(p, q);
};

const store = (left: B.LVal, right: B.Expression, s: B.Statement): B.Statement =>
	({
		type: 'ExpressionStatement',
		loc: s.loc,
		expression: {
			type: 'AssignmentExpression',
			operator: '=',
			left,
			right,
			loc: s.loc,
			swaps: true,
		},
	}) as B.ExpressionStatement;

/** `a = b`, where `a` is an item. */
function stored(s: B.Statement | undefined): (B.AssignmentExpression & Made) | null {
	const e = s?.type === 'ExpressionStatement' ? plain(s.expression) : null;
	return e?.type === 'AssignmentExpression' && e.operator === '=' && isItem(e.left) ? e : null;
}

/** `const t = rows[i]; rows[i] = rows[j]; rows[j] = t;`, written by hand. */
function byHand(program: B.Program): void {
	const lists = find(program, (n): n is B.BlockStatement => n.type === 'BlockStatement');
	for (const { body } of [program, ...lists])
		body.forEach((s, i) => {
			const [d] = s.type === 'VariableDeclaration' ? s.declarations : [];
			const [a, b] = [stored(body[i + 1]), stored(body[i + 2])];
			if (!d?.init || d.id.type !== 'Identifier' || !a || !b) return;
			const held = plain(b.right);
			if (held.type !== 'Identifier' || held.name !== d.id.name) return;
			if (isSame(d.init, a.left) && isSame(a.right, b.left)) a.swaps = b.swaps = true;
		});
}

export function swaps(project: Project): void {
	let held: string | null = null;
	for (const { program } of project.files) byHand(program);
	for (const { program } of project.files)
		rewrite(program, (n) => {
			if (n.type !== 'ExpressionStatement') return undefined;
			const e = plain(n.expression);
			if (e.type !== 'AssignmentExpression' || e.operator !== '=') return undefined;
			if (e.left.type !== 'ArrayPattern' || e.right.type !== 'ArrayExpression') return undefined;
			const [a, b, more] = e.left.elements;
			const [x, y, rest] = e.right.elements;
			if (more || rest || !isItem(a) || !isItem(b) || !x || !y) return undefined;
			if (!isSame(a, y) || !isSame(b, x)) return undefined;
			held ??= project.names.fresh('held');
			return {
				type: 'BlockStatement',
				directives: [],
				loc: n.loc,
				leadingComments: n.leadingComments,
				trailingComments: n.trailingComments,
				body: [
					{ ...variable('const', held, copyOf(y) as B.Expression), loc: n.loc },
					store(a, x as B.Expression, n),
					store(b, id(held), n),
				],
			} as unknown as B.BlockStatement;
		});
}
