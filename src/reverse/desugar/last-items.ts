// `rows.at(-1)!.push(x)`: VBA changes an array only where it is held, and what `at` gives is a copy.
// Where such an item is changed it is named by its index, `rows[rows.length - 1]`, which the analysis
// of shared arrays can store back. An `at` that is only read stays: it gives `undefined` past an end.
import type * as B from '@babel/types';
import type { Project } from './files';
import { membersOf } from './library-methods';
import { copyOf, find, member } from './rewrite';
import { Bindings } from './steps/bindings';

const CHANGES = /^(?:push|pop|shift|unshift|splice|sort|reverse|fill|copyWithin)$/;
/** Where a program looks whether there is an item at all. */
const TESTS =
	/^(?:If|While|DoWhile|For)Statement$|^(?:Logical|Conditional|Binary|Unary|Optional\w+)Expression$/;
const WRAPPED = /^(?:ParenthesizedExpression|TS(?:As|NonNull|Satisfies)Expression)$/;

const plain = (e: B.Node): B.Node =>
	WRAPPED.test(e.type) ? plain((e as B.ParenthesizedExpression).expression) : e;

/** What a node changes a part of: `xs` of `xs.push(1)`, `xs[0] = 1` and `xs[0]++`. */
function changed(n: B.Node): B.Node | null {
	if (n.type === 'CallExpression') {
		const c = n.callee;
		if (c.type !== 'MemberExpression' || c.computed || c.property.type !== 'Identifier')
			return null;
		return CHANGES.test(c.property.name) ? c.object : null;
	}
	const target =
		n.type === 'AssignmentExpression'
			? n.left
			: n.type === 'UpdateExpression' || (n.type === 'UnaryExpression' && n.operator === 'delete')
				? n.argument
				: null;
	const place = target && plain(target);
	return place?.type === 'MemberExpression' ? place.object : null;
}

/** An expression that can be written twice: `this.rows`, `grid[y]`. */
function isPath(e: B.Node): boolean {
	const p = plain(e);
	if (p.type === 'Identifier' || p.type === 'ThisExpression') return true;
	if (p.type !== 'MemberExpression' || !isPath(p.object)) return false;
	return !p.computed || /^(?:Identifier|NumericLiteral|StringLiteral)$/.test(p.property.type);
}

/** Writes `rows.at(-1)` as an index, in its own node; whether it was one. */
function byIndex(e: B.Node): boolean {
	if (e.type !== 'CallExpression' || e.callee.type !== 'MemberExpression') return false;
	const { callee, arguments: args } = e;
	if (callee.computed || callee.property.type !== 'Identifier' || callee.property.name !== 'at')
		return false;
	const [at] = args;
	const isBack = at?.type === 'UnaryExpression' && at.operator === '-';
	const number = isBack ? at.argument : at;
	if (args.length !== 1 || number?.type !== 'NumericLiteral' || !Number.isInteger(number.value))
		return false;
	const list = callee.object as B.Expression;
	if (!isPath(list)) return false;
	const key: B.Expression =
		isBack && number.value > 0
			? ({
					type: 'BinaryExpression',
					operator: '-',
					left: member(copyOf(list), 'length'),
					right: number,
				} as B.BinaryExpression)
			: number;
	const node = e as unknown as Record<string, unknown>;
	delete node.callee;
	delete node.arguments;
	Object.assign(node, { type: 'MemberExpression', object: list, property: key, computed: true });
	return true;
}

/** The parts of a path, from its end: `a.b.at(-1)` and then `a.b` and `a`. */
function indexed(e: B.Node | null): void {
	for (let at = e && plain(e); at;) {
		byIndex(at);
		at = at.type === 'MemberExpression' ? plain(at.object) : null;
	}
}

export function lastItems(project: Project): void {
	if (membersOf(project).has('at')) return;
	for (const { program } of project.files) {
		const all = find(program, (n): n is B.Node => changed(n) !== null);
		if (!all.length) continue;
		const bindings = new Bindings(program);
		for (const n of all) {
			const target = changed(n) as B.Node;
			indexed(target);
			// `const last = rows.at(-1)!; last.push(x);`
			const name = plain(target);
			const b = name.type === 'Identifier' ? bindings.of(name) : undefined;
			const init = b?.node.type === 'VariableDeclarator' ? b.node.init : null;
			if (init && !b?.uses.some(({ parent }) => TESTS.test(parent.type))) indexed(init);
		}
	}
}
