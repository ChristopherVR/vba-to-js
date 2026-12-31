// Whether an expression can be left out: running it changes nothing that the program would miss.
import type * as B from '@babel/types';
import { find, isFunction } from '../desugar/rewrite';
import { plain } from './events';
import type { Model } from './model';

/** Methods of arrays, Maps and texts that only read, and what makes an array or a Map. */
const READS =
	/^(?:get|has|at|slice|concat|includes|indexOf|lastIndexOf|join|keys|values|entries|find|findIndex|findLast|filter|map|some|every|charAt|substring|trim|toLowerCase|toUpperCase|toString|toFixed)$/;
const MAKES = /^(?:Array|Map|Set)$/;

export function isQuiet(e: B.Node, model: Model, seen: ReadonlySet<B.Node> = new Set()): boolean {
	return find(e, (_): _ is B.Node => true).every((n) => {
		switch (n.type) {
			case 'AssignmentExpression':
				return n.left.type === 'Identifier' && seen.has(model.binding(n.left)?.fn as B.Node);
			case 'UpdateExpression':
				return (
					n.argument.type === 'Identifier' && seen.has(model.binding(n.argument)?.fn as B.Node)
				);
			case 'AwaitExpression':
			case 'YieldExpression':
			case 'ThrowStatement':
				return false;
			case 'UnaryExpression':
				return n.operator !== 'delete';
			case 'NewExpression':
				return (
					n.callee.type === 'Identifier' && MAKES.test(n.callee.name) && !model.binding(n.callee)
				);
			case 'CallExpression':
			case 'OptionalCallExpression': {
				const callee = plain(n.callee);
				const fn = model.callee(callee)?.fn;
				if (fn && isFunction(fn))
					return seen.has(fn) || isQuiet(fn.body, model, new Set([...seen, fn]));
				const isMember =
					callee.type === 'MemberExpression' || callee.type === 'OptionalMemberExpression';
				return (
					isMember && callee.property.type === 'Identifier' && READS.test(callee.property.name)
				);
			}
			default:
				return true;
		}
	});
}
