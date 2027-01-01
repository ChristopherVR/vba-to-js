// Arithmetic on values that may be Dates: `b - a` counts milliseconds in TypeScript, and VBA would
// count days. Where nothing tells what a value is, in a program with Dates, it is asked when it runs.
import type * as B from '@babel/types';
import { find } from '../desugar/rewrite';
import { support, supportName } from '../desugar/support-call';
import type { ExpressionWriter } from '../expressions';
import type { ProgramInfo } from '../program-info';
import { isPlainNumber } from '../sums';

const COUNTS = /^(?:[-*/%]|\*\*)$/;

/** A number that the days of a Date and its milliseconds are both above. */
const isSmall = (n: B.Node): boolean => n.type === 'NumericLiteral' && n.value < 10_000;

const known = new WeakMap<ProgramInfo, boolean>();

/** Whether the hand-written files make Dates. */
function hasDates(program: ProgramInfo): boolean {
	let has = known.get(program);
	if (has === undefined) {
		const isDate = (n: B.Node): n is B.NewExpression =>
			n.type === 'NewExpression' && n.callee.type === 'Identifier' && n.callee.name === 'Date';
		has = program.files.some((f) => f.handwritten && find(f.source.program, isDate).length > 0);
		known.set(program, has);
	}
	return has;
}

/** An operation that takes the moment of each Date among its values; itself when none may be one. */
export function ofDates<T extends B.BinaryExpression | B.LogicalExpression>(
	x: ExpressionWriter,
	e: T,
): T {
	if (!x.ctx.handwritten || e.type !== 'BinaryExpression') return e;
	const { left, right } = e;
	const isCompared = /^[<>]=?$/.test(e.operator);
	if (!(COUNTS.test(e.operator) || isCompared) || !hasDates(x.ctx.program)) return e;
	const isOpen = (n: B.Node): boolean => {
		const t = x.kindOf(n);
		if (supportName(n) || /Literal$|^(?:Binary|Unary|Update)Expression$/.test(n.type)) return false;
		return !t || (t.name === 'Variant' && !t.array && !t.list && !t.dict && !t.big);
	};
	// (Two Dates compare as they are.)
	const takes = (n: B.Node, other: B.Node): boolean =>
		isOpen(n) && (!isCompared || (isPlainNumber(x.kindOf(other)) && !isSmall(other)));
	// (A BigInt goes only with another one.)
	if (x.kindOf(left)?.big || x.kindOf(right)?.big) return e;
	const [l, r] = [takes(left, right), takes(right, left)];
	if (!l && !r) return e;
	const moment = (n: B.Node): B.Expression =>
		Object.assign(support('MomentOr', [n]), { loc: n.loc }) as B.Expression;
	return { ...e, left: l ? moment(left) : left, right: r ? moment(right) : right };
}
