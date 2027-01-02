// What a test tells of an expression: in `typeof x === 'object' ? copy(x) : x`, the second `x` is
// no array and no object.
import type * as B from '@babel/types';
import { textOf } from '../loose-items';
import { plain } from './events';

/** Whether `x` is no array where `Array.isArray(x)` came out as `is`, which an object may be. */
export function tellsNoArray(test: B.Node, is: boolean, x: B.Node): boolean {
	const e = plain(test);
	if (e.type === 'UnaryExpression' && e.operator === '!') return tellsNoArray(e.argument, !is, x);
	if (e.type !== 'CallExpression' || is || e.callee.type !== 'MemberExpression') return false;
	const [given] = e.arguments;
	const { object, property: p } = e.callee;
	const isAsked =
		object.type === 'Identifier' &&
		object.name === 'Array' &&
		p.type === 'Identifier' &&
		p.name === 'isArray';
	return isAsked && !!given && textOf(given) === textOf(x);
}

/** Whether `x` holds no array and no object where `test` came out as `is`. */
export function tellsNone(test: B.Node, is: boolean, x: B.Node): boolean {
	const e = plain(test);
	const isIt = (n: B.Node): boolean => textOf(n) === textOf(x);
	if (e.type === 'UnaryExpression' && e.operator === '!') return tellsNone(e.argument, !is, x);
	if (e.type === 'LogicalExpression' && e.operator !== '??') {
		const [left, right] = [tellsNone(e.left, is, x), tellsNone(e.right, is, x)];
		return is === (e.operator === '&&') ? left || right : left && right;
	}
	if (e.type !== 'BinaryExpression') return !is && isIt(e);
	if (!/^[!=]==?$/.test(e.operator)) return false;
	const holds = is === e.operator.startsWith('=');
	const [a, b] = [plain(e.left), plain(e.right)];
	if (a.type === 'UnaryExpression' && a.operator === 'typeof' && isIt(a.argument))
		return b.type === 'StringLiteral' && holds !== (b.value === 'object');
	const isNone = b.type === 'NullLiteral' || (b.type === 'Identifier' && b.name === 'undefined');
	return isNone && holds && isIt(a);
}
