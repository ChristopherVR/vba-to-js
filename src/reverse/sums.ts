// Whether a side of `a + b` is a number for certain, so that VBA's `+` adds as TypeScript does: in VBA
// `"1" + 1` is 2, and `"a" + 1` an error. A value that a Record or a Map says is a number counts, even
// where the key may not be there: `counts[word] = (counts[word] ?? 0) + 1`.
import type * as B from '@babel/types';
import type { ExpressionWriter } from './expressions';
import { isNumber } from './substitutes/numbers';
import type { VbaType } from './types';

export const isPlainNumber = (t: VbaType | null): boolean =>
	!!t && (isNumber(t.name) || !!t.nan) && !t.list && !t.array;

export function isNumeric(e: B.Node, x: ExpressionWriter): boolean {
	switch (e.type) {
		case 'TSNonNullExpression':
		case 'ParenthesizedExpression':
			return isNumeric(e.expression, x);
		case 'LogicalExpression':
			return isNumeric(e.left, x) && isNumeric(e.right, x);
		case 'ConditionalExpression':
			return isNumeric(e.consequent, x) && isNumeric(e.alternate, x);
		default: {
			const { statics } = x.ctx.program;
			return isPlainNumber(x.kindOf(e)) || isPlainNumber(statics.of(e)) || isNumberItem(e, x);
		}
	}
}

/** `counts[word]` and `ages.get(name)` where the items are numbers. */
function isNumberItem(e: B.Node, x: ExpressionWriter): boolean {
	const isGet =
		e.type === 'CallExpression' &&
		e.callee.type === 'MemberExpression' &&
		e.callee.property.type === 'Identifier' &&
		e.callee.property.name === 'get';
	const place = isGet ? e.callee : e;
	if (place.type !== 'MemberExpression') return false;
	const on = x.ctx.program.statics.of(place.object);
	return on?.dict === (isGet ? 'map' : 'record') && on.shape?.hasNumbers?.() === true;
}
