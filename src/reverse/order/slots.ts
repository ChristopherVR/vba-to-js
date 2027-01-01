// The operands of an expression, in the order TypeScript evaluates them. The same walk lists them and
// puts others in their place, so the two always agree.
import type * as B from '@babel/types';
import { bare } from '../substitutes/bare';

/** How an operand is used: what a member is taken of, an index, a value, or a list spread out. */
export type Role = 'object' | 'index' | 'value' | 'spread';

export type Operand = (e: B.Expression, role: Role) => B.Expression;

/** Expressions with several operands that all run (`&&`, `??` and `?:` choose what runs). */
export const HAS_OPERANDS = (e: B.Node): boolean =>
	e.type === 'CallExpression' ||
	e.type === 'NewExpression' ||
	(e.type === 'BinaryExpression' && e.left.type !== 'PrivateName') ||
	(e.type === 'TemplateLiteral' && e.expressions.length > 1) ||
	e.type === 'ArrayExpression' ||
	e.type === 'ObjectExpression' ||
	(e.type === 'MemberExpression' && e.computed);

/** How an operand that may be a place (an array in a field) is taken apart, or not. */
export type Whole = (e: B.Expression) => boolean;

/** A place as its base and its indexes, which can be kept while the place itself stays one. */
export function placeParts(e: B.Expression, take: Operand, isObject: Whole): B.Expression {
	const at = bare(e) as B.Expression;
	// `(o[k] ??= []).push(x)` stores first, and then changes what is there.
	if (at.type === 'AssignmentExpression') return at;
	// The array of a variable is changed where it is: a temporary would be a copy.
	if (at.type === 'Identifier' && !isObject(at)) return at;
	if (at.type !== 'MemberExpression') return at.type === 'ThisExpression' ? at : take(e, 'object');
	const { object } = at;
	const from =
		object.type === 'Super'
			? object
			: isObject(object)
				? object.type === 'ThisExpression'
					? object
					: take(object, 'object')
				: placeParts(object, take, isObject);
	const property = at.computed ? take(at.property as B.Expression, 'index') : at.property;
	return { ...at, object: from, property } as B.MemberExpression;
}

function argument<T extends B.Node>(
	a: T,
	take: Operand,
	place: (e: B.Expression) => B.Expression,
): T {
	if (a.type !== 'SpreadElement') return place(a as B.Node as B.Expression) as B.Node as T;
	const list = a.argument;
	// `f(...[a, b])` passes each item.
	if (list.type === 'ArrayExpression') return { ...a, argument: items(list, take) } as B.Node as T;
	return { ...a, argument: take(list, 'spread') } as B.Node as T;
}

const items = (e: B.ArrayExpression, take: Operand): B.ArrayExpression => ({
	...e,
	elements: e.elements.map((i) => i && argument(i, take, (x) => take(x, 'value'))),
});

/** What decides how the operands of a call are taken. */
export interface CallShape {
	/** Whether the object of a method is an operand (a module or `Math` is not). */
	isValue(e: B.Node): boolean;
	/** Whether the object stays a place: the method changes the array in it. */
	isPlace(e: B.Expression): boolean;
	/** Whether an argument stays a place, as the function may change the array in it. */
	isLent(e: B.Expression): boolean;
	isObject: Whole;
}

/** `e` with each operand replaced by what `take` gives for it. */
export function withOperands<T extends B.Node>(e: T, take: Operand, shape: CallShape): T {
	const made = (n: B.Node): T => n as T;
	const n = e as B.Node;
	const value = (x: B.Expression): B.Expression => take(x, 'value');
	switch (n.type) {
		case 'BinaryExpression':
			return made({ ...n, left: value(n.left as B.Expression), right: value(n.right) });
		case 'TemplateLiteral':
			return made({ ...n, expressions: n.expressions.map((x) => value(x as B.Expression)) });
		case 'ArrayExpression':
			return made(items(n, take));
		case 'ObjectExpression':
			return made({
				...n,
				properties: n.properties.map((p) => {
					if (p.type === 'SpreadElement') return { ...p, argument: take(p.argument, 'spread') };
					if (p.type !== 'ObjectProperty') return p;
					const key = p.computed ? take(p.key as B.Expression, 'index') : p.key;
					return { ...p, key, value: value(p.value as B.Expression), shorthand: false };
				}),
			});
		case 'MemberExpression': {
			const object = n.object.type === 'Super' ? n.object : take(n.object, 'object');
			return made({ ...n, object, property: take(n.property as B.Expression, 'index') });
		}
		case 'NewExpression':
		case 'CallExpression': {
			let callee = n.callee as B.Expression;
			if (n.type === 'CallExpression') callee = calleeWith(callee, take, shape);
			const pass = (x: B.Expression): B.Expression =>
				shape.isLent(x) ? placeParts(x, take, shape.isObject) : value(x);
			return made({
				...n,
				callee,
				arguments: n.arguments.map((a) => argument(a, take, pass)),
			} as B.CallExpression);
		}
		default:
			return e;
	}
}

function calleeWith(callee: B.Expression, take: Operand, shape: CallShape): B.Expression {
	if (callee.type === 'Identifier') return shape.isValue(callee) ? take(callee, 'object') : callee;
	if (callee.type !== 'MemberExpression' || callee.object.type === 'Super') return callee;
	const { object } = callee;
	if (!shape.isValue(object)) return callee;
	const from = shape.isPlace(object)
		? placeParts(object, take, shape.isObject)
		: take(object, 'object');
	const property = callee.computed
		? take(callee.property as B.Expression, 'index')
		: callee.property;
	return { ...callee, object: from, property } as B.MemberExpression;
}
