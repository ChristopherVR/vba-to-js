// `n + d` and `n - d`, `n` declared a number and `d` a Date: Excel does not look whether the result
// is a Date it can print, as it does for `d + n`. A String does the same before
// `-`.
import type { BinaryExpression } from 'vba-interpreter/lang';
import type { BoundProgram, StaticType } from 'vba-interpreter/semantic';

const NUMBERS = new Set([2, 3, 4, 5, 6, 11, 17, 20]);
const vtOf = (type: StaticType): number => (type.kind === 'scalar' ? type.vt : -1);

export function givesAnyDate(bound: BoundProgram, e: BinaryExpression): boolean {
	if ((e.operator !== '+' && e.operator !== '-') || vtOf(bound.typeOf(e.right)) !== 7) return false;
	const left = vtOf(bound.typeOf(e.left));
	return NUMBERS.has(left) || (left === 8 && e.operator === '-');
}
