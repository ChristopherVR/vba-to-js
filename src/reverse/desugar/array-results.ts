// Which expressions may give an array that another one is given: `l ?? []`, `l.sort()`.
import type * as B from '@babel/types';
import { plain } from '../array-changes';

const SAME = /^(?:sort|reverse|fill|copyWithin)$/;

/** The expressions one of which gives the value of `e`. */
export function results(e: B.Node): B.Node[] {
	const own = plain(e);
	switch (own.type) {
		case 'ConditionalExpression':
			return [...results(own.consequent), ...results(own.alternate)];
		case 'LogicalExpression':
			return own.operator === '&&'
				? results(own.right)
				: [...results(own.left), ...results(own.right)];
		case 'SequenceExpression':
			return results(own.expressions.at(-1) as B.Expression);
		case 'AssignmentExpression':
			return own.operator === '=' ? results(own.right) : [own.left, ...results(own.right)];
		case 'CallExpression':
			return own.callee.type === 'MemberExpression' &&
				own.callee.property.type === 'Identifier' &&
				SAME.test(own.callee.property.name)
				? results(own.callee.object)
				: [own];
		default:
			return [own];
	}
}
