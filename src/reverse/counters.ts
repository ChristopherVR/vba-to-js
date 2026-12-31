// Whether the variable of a `for` loop is a whole number, which a Long holds: `let x = w / 2` or
// `x += 0.25` need a Double.
import type * as B from '@babel/types';
import { bare } from './substitutes/bare';
import { visitAll } from './function-shape';
import type { ExpressionWriter } from './expressions';

const WHOLE_MATH = /^(?:floor|ceil|round|trunc|sign)$/;
const WHOLE = /^(?:Long|Integer|Byte)$/;
/** Methods whose arguments are positions. */
const BY_POSITION =
	/^(?:charAt|charCodeAt|codePointAt|at|slice|substring|substr|splice|indexOf|padStart|padEnd|repeat)$/;

export function isWhole(at: B.Node, x: ExpressionWriter): boolean {
	const e = bare(at);
	switch (e.type) {
		case 'NumericLiteral':
			return Number.isInteger(e.value) && Math.abs(e.value) < 2 ** 31;
		case 'UnaryExpression':
			return /^[-+]$/.test(e.operator) && isWhole(e.argument, x);
		case 'BinaryExpression':
			if (/^(?:[|&^]|<<|>>)$/.test(e.operator)) return true;
			return /^[-+*%]$/.test(e.operator) && isWhole(e.left, x) && isWhole(e.right, x);
		case 'ConditionalExpression':
			return isWhole(e.consequent, x) && isWhole(e.alternate, x);
		case 'CallExpression': {
			const { callee } = e;
			if (
				callee.type === 'MemberExpression' &&
				callee.object.type === 'Identifier' &&
				callee.object.name === 'Math' &&
				callee.property.type === 'Identifier'
			) {
				if (/^(?:max|min|abs)$/.test(callee.property.name))
					return e.arguments.every((a) => isWhole(a, x));
				return WHOLE_MATH.test(callee.property.name);
			}
			return isLong(e, x);
		}
		default:
			return isLong(e, x);
	}
}

const isLong = (e: B.Node, x: ExpressionWriter): boolean => {
	const t = x.kindOf(e);
	return !!t && !t.list && !t.array && !t.missing && WHOLE.test(t.name);
};

/** Whether every value that a loop gives its variable is whole, once the first one is. */
export function stepsWhole(loop: B.ForStatement, name: string, x: ExpressionWriter): boolean {
	let whole = true;
	visitAll([loop.body, ...(loop.update ? [loop.update] : [])], (n) => {
		if (n.type !== 'AssignmentExpression') return;
		const left = bare(n.left);
		if (left.type !== 'Identifier' || left.name !== name) return;
		if (!/^(?:[-+*%|&^]|<<|>>)?=$/.test(n.operator)) whole = false;
		// `x *= 1000` leaves what a Long holds.
		else if (n.operator === '*=' || !isWhole(n.right, x)) whole = false;
	});
	return whole;
}

/** Whether a loop uses its variable as a position, which only a whole number is. */
export function isPosition(loop: B.ForStatement, name: string): boolean {
	const holds = (at: B.Node): boolean => {
		const e = bare(at);
		if (e.type === 'BinaryExpression') return holds(e.left) || holds(e.right);
		return e.type === 'Identifier' && e.name === name;
	};
	let found = false;
	visitAll(loop.body, (n) => {
		if (n.type === 'MemberExpression' && n.computed && holds(n.property)) found = true;
		if (
			n.type === 'CallExpression' &&
			n.callee.type === 'MemberExpression' &&
			n.callee.property.type === 'Identifier' &&
			BY_POSITION.test(n.callee.property.name) &&
			n.arguments.some(holds)
		)
			found = true;
	});
	return found;
}
