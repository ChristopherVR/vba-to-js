// A function of the JavaScript library used as a value: `xs.map(Number)`, `const max = Math.max`.
// What the writers know is its call, so the value becomes a function that makes it.
import type * as B from '@babel/types';
import { locals } from './async-names';
import type { Project } from './files';
import { fileNamesOf } from './globals';
import { call, find, id, isFunction, rewrite, typed } from './rewrite';
import { arrow, keyword } from './support-call';

const words = (text: string): ReadonlySet<string> => new Set(text.split(' '));

/** Functions of one argument, by the object they are members of. */
const ONE: Readonly<Record<string, ReadonlySet<string>>> = {
	'': words(
		'Number String Boolean BigInt isNaN isFinite parseFloat encodeURIComponent decodeURIComponent encodeURI decodeURI btoa atob',
	),
	Math: words(
		'abs acos asin atan cbrt ceil cos exp expm1 floor log log10 log1p log2 round sign sin sqrt tan trunc',
	),
	Number: words('isInteger isNaN isFinite isSafeInteger parseFloat'),
	Array: words('isArray'),
	Object: words('keys values entries fromEntries freeze'),
	JSON: words('stringify parse'),
	String: words('fromCharCode'),
};
/** Functions of two arguments. */
const TWO: Readonly<Record<string, ReadonlySet<string>>> = {
	'': words('parseInt'),
	Math: words('pow atan2'),
	Number: words('parseInt'),
	Object: words('is'),
};
const ANY: Readonly<Record<string, ReadonlySet<string>>> = {
	Math: words('max min'),
};

/** Where a node's child is a value that is handed on. */
const HANDED = words(
	'CallExpression.arguments OptionalCallExpression.arguments NewExpression.arguments ' +
		'VariableDeclarator.init AssignmentExpression.right ObjectProperty.value ClassProperty.value ' +
		'ArrayExpression.elements ReturnStatement.argument ArrowFunctionExpression.body ' +
		'ConditionalExpression.consequent ConditionalExpression.alternate ' +
		'LogicalExpression.left LogicalExpression.right AssignmentPattern.right ' +
		'ExportDefaultDeclaration.declaration',
);

/** The callbacks of an array, which are given the item, its index and the array. */
const EACH = words('forEach map flatMap filter some every find findIndex');

export function libraryValues(project: Project): void {
	for (const file of project.files) {
		const own = fileNamesOf(file);
		const hidden = hiddenIn(file.program);
		rewrite(file.program, (n, parent, key) => {
			if (!parent || !HANDED.has(`${parent.type}.${key}`)) return;
			const found = named(n);
			if (!found || own.has(found.object || found.name) || hidden.has(rootOf(n))) return;
			const count = argumentsOf(found, parent, key);
			if (count === null) return;
			return functionOf(n as B.Expression, count, found.object === 'Math');
		});
	}
}

/** The identifiers that name a parameter or local of a function. */
function hiddenIn(program: B.Node): WeakSet<B.Node> {
	const out = new WeakSet<B.Node>();
	for (const f of find(program, isFunction)) {
		const names = new Set(locals(f));
		for (const i of find(f, (n): n is B.Identifier => n.type === 'Identifier' && names.has(n.name)))
			out.add(i);
	}
	return out;
}

const rootOf = (n: B.Node): B.Node => (n.type === 'MemberExpression' ? n.object : n);

interface Named {
	readonly object: string;
	readonly name: string;
}

function named(n: B.Node): Named | null {
	if (n.type === 'Identifier') return { object: '', name: n.name };
	if (n.type !== 'MemberExpression' || n.computed) return null;
	if (n.object.type !== 'Identifier' || n.property.type !== 'Identifier') return null;
	return { object: n.object.name, name: n.property.name };
}

/** How many arguments the function takes (`Infinity`: any number), or null for one not known. */
function argumentsOf({ object, name }: Named, parent: B.Node, key: string): number | null {
	if (ONE[object]?.has(name)) return 1;
	if (TWO[object]?.has(name)) return isEach(parent, key) || name !== 'parseInt' ? 2 : 1;
	if (ANY[object]?.has(name)) return Infinity;
	if (object === 'console' && /^(?:log|info|warn|error|debug)$/.test(name))
		return isEach(parent, key) ? 3 : Infinity;
	return null;
}

function isEach(parent: B.Node, key: string): boolean {
	if (key !== 'arguments' || !('callee' in parent)) return false;
	const { callee } = parent;
	return (
		(callee.type === 'MemberExpression' || callee.type === 'OptionalMemberExpression') &&
		callee.property.type === 'Identifier' &&
		EACH.has(callee.property.name)
	);
}

function functionOf(callee: B.Expression, count: number, numbers: boolean): B.Expression {
	if (count === Infinity)
		return arrow(
			[{ type: 'RestElement', argument: id('values') } as B.RestElement],
			call(callee, [{ type: 'SpreadElement', argument: id('values') } as B.SpreadElement]),
		);
	const names = ['value', 'other', 'all'].slice(0, count);
	const params = names.map((name) =>
		numbers ? { ...id(name), typeAnnotation: typed(keyword('Number')) } : id(name),
	);
	return arrow(params, call(callee, names.map(id)));
}
