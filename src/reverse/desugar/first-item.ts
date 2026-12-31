// `map.keys().next().value`, the first key: VBA has the keys as an array, and the iterator that is
// made for this one step is not needed. (An iterator that is kept is written in steps/.)
import type * as B from '@babel/types';
import type { Project } from './files';
import { call, isFunction, keyName, member, rewrite } from './rewrite';

const LISTED: ReadonlySet<string> = new Set(['keys', 'values', 'entries', 'matchAll']);

const plain = (e: B.Node): B.Node =>
	e.type === 'ParenthesizedExpression' ||
	e.type === 'TSNonNullExpression' ||
	e.type === 'TSAsExpression'
		? plain(e.expression)
		: e;

/** `object.name(...)`: the object, when `e` is a call of a method that `names` has. */
function called(e: B.Node, names: ReadonlySet<string>): { name: string; object: B.Node } | null {
	if (e.type !== 'CallExpression' || e.callee.type !== 'MemberExpression') return null;
	const { object, property, computed } = e.callee;
	if (computed || property.type !== 'Identifier' || !names.has(property.name)) return null;
	return { name: property.name, object };
}

/** Whether a member of a class may give an iterator: it says of no array that it is what it gives. */
const isSteps = (m: B.ClassBody['body'][number]): boolean =>
	!isFunction(m) ||
	m.returnType?.type !== 'TSTypeAnnotation' ||
	!/^TS(?:ArrayType|TypeOperator|TupleType|\w+Keyword)$/.test(m.returnType.typeAnnotation.type);

const NEXT: ReadonlySet<string> = new Set(['next']);

export function firstItems(project: Project): void {
	// A class may have a `values` of its own, which may never end.
	const own = new Set(
		project.classes().flatMap((c) => c.node.body.body.filter(isSteps).map(keyName)),
	);
	for (const { program } of project.files)
		rewrite(program, (n) => {
			if (n.type !== 'MemberExpression' || n.computed || n.property.type !== 'Identifier') return;
			const part = n.property.name;
			if (part !== 'value' && part !== 'done') return;
			const step = called(plain(n.object), NEXT);
			const list = step && plain(step.object);
			const made = list && called(list, LISTED);
			if (!made || own.has(made.name)) return;
			const items = {
				type: 'ArrayExpression',
				elements: [{ type: 'SpreadElement', argument: list }],
				loc: n.loc,
			} as unknown as B.ArrayExpression;
			const zero = { type: 'NumericLiteral', value: 0 } as B.NumericLiteral;
			if (part === 'value') return Object.assign(call(member(items, 'at'), [zero]), { loc: n.loc });
			return {
				type: 'BinaryExpression',
				operator: '===',
				left: member(items, 'length'),
				right: zero,
				loc: n.loc,
			} as unknown as B.BinaryExpression;
		});
}
