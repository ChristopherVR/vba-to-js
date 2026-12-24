// A generator (`function* f()`) is a function that returns the values it yields: VBA cannot suspend
// a procedure. One that never ends, whose `next` is called, or that uses what `yield` gives back
// has no such form and stays as it is, to be refused.
import type * as B from '@babel/types';
import { type HandFile, type Project } from './files';
import {
	call,
	find,
	giveBack,
	id,
	isFunction,
	member,
	rewrite,
	run,
	typed,
	variable,
} from './rewrite';

type Generator = B.FunctionDeclaration | B.FunctionExpression | B.ClassMethod | B.ObjectMethod;

const isGenerator = (n: B.Node): n is Generator =>
	isFunction(n) && n.type !== 'ArrowFunctionExpression' && (n as Generator).generator === true;

const isYield = (n: B.Node): n is B.YieldExpression => n.type === 'YieldExpression';

export function generators(project: Project): void {
	for (const file of project.files) {
		const stepped = steppedThrough(file);
		for (const f of find(file.program, isGenerator)) {
			if (f.async || stepped || !ends(f) || !yieldsStatements(f)) continue;
			collect(project, file, f);
		}
	}
}

/** `numbers().next()`, or a `next` of what a variable holds: the caller takes the values one by one. */
function steppedThrough({ program }: HandFile): boolean {
	return (
		find(
			program,
			(n): n is B.CallExpression =>
				n.type === 'CallExpression' &&
				n.callee.type === 'MemberExpression' &&
				!n.callee.computed &&
				n.callee.property.type === 'Identifier' &&
				['next', 'return', 'throw'].includes(n.callee.property.name) &&
				n.callee.object.type !== 'ThisExpression',
		).length > 0
	);
}

/** The nodes of a function that are its own, not of a function in it. */
const ownNodes = <T extends B.Node>(f: B.Node, test: (n: B.Node) => n is T): T[] =>
	find(f, test, (n) => n === f || !isFunction(n));

function yieldsStatements(f: Generator): boolean {
	const statements = new Set<B.Node>(
		ownNodes(f, (n): n is B.ExpressionStatement => n.type === 'ExpressionStatement').map(
			(s) => s.expression,
		),
	);
	return ownNodes(f, isYield).every((y) => statements.has(y));
}

/** Whether no loop that yields runs for ever. */
function ends(f: Generator): boolean {
	const loops = ownNodes(f, (n): n is B.WhileStatement => {
		if (n.type === 'ForStatement') return !n.test;
		if (n.type !== 'WhileStatement' && n.type !== 'DoWhileStatement') return false;
		const { test } = n;
		return (
			(test.type === 'BooleanLiteral' && test.value) ||
			(test.type === 'NumericLiteral' && test.value !== 0)
		);
	});
	return loops.every(
		(loop) =>
			ownNodes(loop, isYield).length === 0 ||
			ownNodes(loop, (n): n is B.Statement =>
				['BreakStatement', 'ReturnStatement', 'ThrowStatement'].includes(n.type),
			).length > 0,
	);
}

function collect(project: Project, file: HandFile, f: Generator): void {
	project.note(
		file,
		f,
		'A generator is a function that returns all its values in an array: it runs to its end before the first one is used',
	);
	const list = project.names.fresh('yielded');
	const item = itemType(f);
	rewrite(f.body, (n) => {
		if (isFunction(n)) return false;
		if (n.type === 'ReturnStatement') return { ...n, argument: id(list) } as B.ReturnStatement;
		if (n.type !== 'ExpressionStatement' || !isYield(n.expression)) return;
		const { delegate, argument } = n.expression;
		if (!delegate) return add(list, argument ?? id('undefined'), n);
		const each = project.names.fresh('item');
		return {
			type: 'ForOfStatement',
			left: variable('const', each, null),
			right: argument as B.Expression,
			body: add(list, id(each), n),
			await: false,
			loc: n.loc,
		} as unknown as B.ForOfStatement;
	});
	const { body } = f.body;
	body.unshift(
		variable(
			'const',
			list,
			{ type: 'ArrayExpression', elements: [] } as unknown as B.Expression,
			item,
		),
	);
	if (body.at(-1)?.type !== 'ReturnStatement') body.push(giveBack(id(list)));
	f.generator = false;
	f.returnType = typed(item);
}

const add = (list: string, value: B.Expression, at: B.Node): B.ExpressionStatement =>
	Object.assign(run(call(member(id(list), 'push'), [value])), { loc: at.loc });

/** `Generator<number>` as `number[]`. */
function itemType(f: Generator): B.TSType {
	const t = f.returnType?.type === 'TSTypeAnnotation' ? f.returnType.typeAnnotation : null;
	const item = t?.type === 'TSTypeReference' ? t.typeParameters?.params[0] : undefined;
	return {
		type: 'TSArrayType',
		elementType: item ?? { type: 'TSAnyKeyword' },
	} as B.TSArrayType;
}
