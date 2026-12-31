// Objects in arithmetic and comparisons: `total > limit` compares what the `valueOf` of their class
// gives. VBA would ask for a default member.
import type * as B from '@babel/types';
import { call, member } from '../desugar/rewrite';
import type { ExpressionWriter } from '../expressions';

/** Operators that take numbers, or texts, of objects. */
const COUNTS = /^(?:[-+*/%<>&|^~]|\*\*|[<>]=|<<|>>>?)$/;

function operand<T extends B.Node>(x: ExpressionWriter, e: T): T {
	if (e.type === 'PrivateName') return e;
	if (x.classOf(e)?.members.get('valueof')?.kind !== 'method') return e;
	const value = call(member(e as B.Node as B.Expression, 'valueOf'));
	return Object.assign(value, { loc: e.loc }) as B.Node as T;
}

/** An operation with the values of its objects; the operation itself when it has none. */
export function ofValues<T extends B.UnaryExpression | B.BinaryExpression | B.LogicalExpression>(
	x: ExpressionWriter,
	e: T,
): T {
	if (!x.ctx.handwritten || !COUNTS.test(e.operator)) return e;
	if (e.type === 'UnaryExpression') {
		const argument = operand(x, e.argument);
		return argument === e.argument ? e : { ...e, argument };
	}
	const [left, right] = [operand(x, e.left), operand(x, e.right)];
	return left === e.left && right === e.right ? e : { ...e, left, right };
}
