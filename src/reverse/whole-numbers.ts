// Sums and products of whole numbers. VBA works them out in the type of the operands: `200 * 200` is
// an Integer and overflows, and so is `i * i` for a Long above 46340. TypeScript's numbers do not. So
// where the result may not fit, one side is made a Double: `24 * 60 * 60# * 1000`, `CDbl(i) * i`, `W * 1# * H` for constants.
// (A Variant grows by itself, and with a Double on one side the result is one.)
import type * as B from '@babel/types';
import type { ExpressionWriter } from './expressions';
import { atom, binaryOut, type Out } from './syntax';

/** The most a whole number can be, and whether VBA holds it as an Integer. */
interface Whole {
	readonly most: number;
	readonly isInteger: boolean;
}

const INTEGER = 32_767;
const LONG = 2_147_483_647;
/** What a length, a position or a count of a loop is taken to stay below. */
const COUNT = 2 ** 24;

/** Functions of a date, which give a Variant. */
const GETTER = /^get(?:UTC)?(?:FullYear|Month|Date|Day|Hours|Minutes|Seconds)$/;

/** What a value is when VBA holds it as a whole number; null for any other. */
function wholeOf(e: B.Node, x: ExpressionWriter): Whole | null {
	switch (e.type) {
		case 'ParenthesizedExpression':
		case 'TSNonNullExpression':
		case 'TSAsExpression':
			return wholeOf(e.expression, x);
		case 'UnaryExpression':
			if (e.operator === '~') return { most: LONG, isInteger: false };
			return e.operator === '-' ? wholeOf(e.argument, x) : null;
		case 'NumericLiteral':
			return Number.isInteger(e.value) && e.value <= LONG
				? { most: e.value, isInteger: e.value <= INTEGER }
				: null;
		case 'BinaryExpression': {
			if (/^(?:[&|^]|<<)$/.test(e.operator)) return bitsOf(e);
			const made = resultOf(e, x);
			return made && fits(made) ? made : null;
		}
		default: {
			const constant = constantOf(e, x);
			if (constant) return constant;
			const t = x.kindOf(e);
			if (t?.name !== 'Long' || t.array || t.list || isGetter(e)) return null;
			return { most: COUNT, isInteger: false };
		}
	}
}

/** What a bitwise operator gives, a Long: `x & 255` is no more than 255. */
function bitsOf(e: B.BinaryExpression): Whole {
	const masks = [e.left, e.right].flatMap((side) =>
		e.operator === '&' && side.type === 'NumericLiteral' && side.value <= LONG ? [side.value] : [],
	);
	return { most: Math.min(LONG, ...masks), isInteger: false };
}

const isGetter = (e: B.Node): boolean =>
	e.type === 'CallExpression' &&
	e.callee.type === 'MemberExpression' &&
	e.callee.property.type === 'Identifier' &&
	GETTER.test(e.callee.property.name);

/** A constant (`Const W = 640` is an Integer) or a member of an enum, a Long. */
function constantOf(e: B.Node, x: ExpressionWriter): Whole | null {
	if (e.type === 'Identifier') {
		const b = x.ctx.program.statics.binding(e);
		const node = b?.kind === 'variable' ? b.node : null;
		if (node?.type !== 'VariableDeclarator' || node.id.type !== 'Identifier' || !node.init) return null;
		if (b?.uses.some((u) => u.write)) return null;
		return isLiteral(node.init) ? wholeOf(node.init, x) : null;
	}
	if (e.type !== 'MemberExpression' || e.object.type !== 'Identifier') return null;
	return x.ctx.program.enums.has(e.object.name.toLowerCase()) && !x.isString(e)
		? { most: COUNT, isInteger: false }
		: null;
}

/** Whether a value is made of numbers and constants alone. */
function isLiteral(e: B.Node): boolean {
	switch (e.type) {
		case 'NumericLiteral':
		case 'Identifier':
			return true;
		case 'UnaryExpression':
			return isLiteral(e.argument);
		case 'BinaryExpression':
			return isLiteral(e.left) && isLiteral(e.right);
		default:
			return false;
	}
}

const fits = (w: Whole): boolean => w.most <= (w.isInteger ? INTEGER : LONG);

/** What a sum or product of two whole numbers can be, before asking whether it fits. */
function resultOf(e: B.BinaryExpression, x: ExpressionWriter): Whole | null {
	if (e.operator !== '+' && e.operator !== '-' && e.operator !== '*') return null;
	const l = wholeOf(e.left, x);
	const r = l && wholeOf(e.right, x);
	if (!l || !r) return null;
	return {
		most: e.operator === '*' ? l.most * r.most : l.most + r.most,
		isInteger: l.isInteger && r.isInteger,
	};
}

/** The sides of an operator as they are written: one a Double where VBA's result could overflow. */
export function wide(
	e: B.BinaryExpression | B.LogicalExpression,
	l: Out,
	r: Out,
	x: ExpressionWriter,
): readonly [Out, Out] {
	const made = e.type === 'BinaryExpression' && x.ctx.handwritten ? resultOf(e, x) : null;
	if (!made || fits(made)) return [l, r];
	const [left, right] = [asDouble(l), asDouble(r)];
	if (right) return [l, right];
	if (left) return [left, r];
	// (A Const takes no call.)
	return [isLiteral(e) ? binaryOut('*', l, atom('1#')) : atom(`CDbl(${l.text})`), r];
}

/** A literal as a Double: `60#`. */
const asDouble = (o: Out): Out | null =>
	/^-?\d+&?$/.test(o.text) ? { ...o, text: `${o.text.replace('&', '')}#` } : null;
