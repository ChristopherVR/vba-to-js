// Where a statement or an expression awaits, and in what order an expression takes its operands.
import type * as B from '@babel/types';
import { find, isFunction } from './rewrite';

/** The awaits of a node that belong to the function it is in. */
export function ownAwaits(node: B.Node | null | undefined): B.AwaitExpression[] {
	if (!node) return [];
	return find(
		{ type: 'File', node } as unknown as B.Node,
		(n): n is B.AwaitExpression => n.type === 'AwaitExpression',
		(n) => !isFunction(n) && n.type !== 'ClassBody',
	);
}

export const waits = (n: B.Node | null | undefined): boolean =>
	ownAwaits(n).length > 0 ||
	(!!n &&
		find(
			{ type: 'File', node: n } as unknown as B.Node,
			(f): f is B.ForOfStatement => f.type === 'ForOfStatement' && f.await,
			(f) => !isFunction(f),
		).length > 0);

/** Where an expression keeps its operands, in the order they are evaluated; null when some may not be. */
export function operands(e: B.Expression): [string, number | null][] | null {
	const list = (key: string, items: readonly unknown[]): [string, number][] =>
		items.map((_, i) => [key, i]);
	switch (e.type) {
		case 'CallExpression':
		case 'NewExpression':
			if (e.arguments.some((a) => a.type === 'SpreadElement')) return null;
			// `x.f(await y)` with a receiver that awaits: the receiver is taken first.
			return [['callee', null], ...list('arguments', e.arguments)];
		case 'MemberExpression':
			return e.computed
				? [
						['object', null],
						['property', null],
					]
				: [['object', null]];
		case 'BinaryExpression':
			return [
				['left', null],
				['right', null],
			];
		case 'LogicalExpression':
			return waits(e.right) ? null : [['left', null]];
		case 'ConditionalExpression':
			return waits(e.consequent) || waits(e.alternate) ? null : [['test', null]];
		case 'UnaryExpression':
			return [['argument', null]];
		case 'TemplateLiteral':
			return list('expressions', e.expressions);
		case 'ArrayExpression':
			return e.elements.some((x) => x?.type === 'SpreadElement')
				? null
				: list('elements', e.elements);
		case 'AssignmentExpression':
			return e.operator === '=' && simplePlace(e.left) ? [['right', null]] : null;
		case 'ParenthesizedExpression':
		case 'TSAsExpression':
		case 'TSNonNullExpression':
		case 'TSSatisfiesExpression':
			return [['expression', null]];
		default:
			return null;
	}
}

const simplePlace = (n: B.Node): boolean =>
	n.type === 'Identifier' ||
	(n.type === 'MemberExpression' &&
		!n.computed &&
		/^(?:Identifier|ThisExpression)$/.test(n.object.type));
