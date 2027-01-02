// Where an expression stands: whether only its truth is asked for, and whether it is a value.
import type * as B from '@babel/types';
import { isMember, memberName } from './methods';

/** The same object by the same names. */
export function isSame(a: B.Node, b: B.Node): boolean {
	if (a.type !== b.type) return false;
	if (a.type === 'Identifier') return a.name === (b as B.Identifier).name;
	if (a.type === 'ThisExpression') return true;
	return (
		isMember(a) &&
		isMember(b) &&
		memberName(a) !== null &&
		memberName(a) === memberName(b) &&
		isSame(a.object, b.object)
	);
}

/** Whether only the truth of a value is asked for. */
export const isTest = (parent: B.Node, key: string): boolean =>
	key === 'test' ||
	(parent.type === 'UnaryExpression' && parent.operator === '!') ||
	(parent.type === 'LogicalExpression' && key === 'left' && parent.operator !== '??');

/** Whether a member is read for the function it is: not called, stored into or asked about. */
export function isValue(parent: B.Node, key: string): boolean {
	switch (parent.type) {
		case 'CallExpression':
		case 'OptionalCallExpression':
		case 'NewExpression':
			return key === 'arguments';
		case 'AssignmentExpression':
			return key === 'right';
		case 'MemberExpression':
		case 'OptionalMemberExpression':
		case 'UnaryExpression':
		case 'UpdateExpression':
		case 'BinaryExpression':
		case 'IfStatement':
		case 'TaggedTemplateExpression':
			return false;
		case 'ParenthesizedExpression':
		case 'TSNonNullExpression':
			return false;
		case 'LogicalExpression':
		case 'ConditionalExpression':
			return !(key === 'left' || key === 'test');
		case 'ForOfStatement':
		case 'ForInStatement':
			return key === 'right';
		default:
			return !/Pattern$|^RestElement$/.test(parent.type) || key === 'right';
	}
}
