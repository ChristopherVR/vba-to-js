// When the operands of arithmetic that are objects give their values.
import type { Expression } from 'vba-interpreter/lang';
import type { BoundProgram, StaticType } from 'vba-interpreter/semantic';
import { call, str, type Expr } from '../ts/ast';
import type { ExpressionTranslator } from './expressions';
import { callsOut } from './lifetime';

/** The default member of the class an object is declared as, when that has a type of its own. */
export function defaultMemberType(
	bound: BoundProgram,
	e: Expression,
): { readonly name: string; readonly type: StaticType } | undefined {
	const type = bound.typeOf(e);
	const member =
		type.kind === 'object' && type.classModule
			? bound.module(type.classModule)?.defaultMember
			: undefined;
	const result = member?.reader?.returnType;
	return member && result?.kind === 'scalar' ? { name: member.name, type: result } : undefined;
}

const WHOLE = ['Byte', 'Integer', 'Long'];

/**
 * The declared type of an operand: of the default member of an object, or of arithmetic on such
 * whole numbers, which the binder gives as a Variant. Undefined where VBA works with a Variant.
 */
function operandType(bound: BoundProgram, e: Expression): StaticType | undefined {
	if (e.kind === 'Paren') return operandType(bound, e.expression);
	const type = bound.typeOf(e);
	if (type.kind === 'object') return defaultMemberType(bound, e)?.type;
	if (type.kind !== 'variant') return type;
	if (e.kind !== 'Binary' || !['+', '-', '*'].includes(e.operator)) return undefined;
	const [left, right] = [operandType(bound, e.left), operandType(bound, e.right)];
	const width = (t: StaticType | undefined): number =>
		t?.kind === 'scalar' && !t.enumName ? WHOLE.indexOf(t.name) : -1;
	if (width(left) < 0 || width(right) < 0) return undefined;
	return width(left) > width(right) ? left : right;
}

/** Whether no operand is a Variant, as far as VBA is concerned. */
export const isTyped = (bound: BoundProgram, ...operands: readonly Expression[]): boolean =>
	operands.every((e) => operandType(bound, e) !== undefined);

/**
 * Whether arithmetic on operands of which none is a Variant still works as on Variants, where
 * `cell * 32767` widens to a Long: an object whose default member has no declared type is one.
 */
export const widens = (bound: BoundProgram, ...operands: readonly Expression[]): boolean =>
	!isTyped(bound, ...operands);

/** Whether the operation is one of a Byte or an Integer, whose result has to fit that type. */
export const isSmallOperation = (
	bound: BoundProgram,
	...operands: readonly Expression[]
): boolean =>
	operands.some((e) => ['object', 'variant'].includes(bound.typeOf(e).kind)) &&
	operands.every((e) => {
		const type = operandType(bound, e);
		return type?.kind === 'scalar' && !type.enumName && /^(Byte|Integer)$/.test(type.name);
	});

/** An operand of such an operation: a JavaScript number does not know its VBA type. */
export function smallOperand(x: ExpressionTranslator, value: Expr, e: Expression): Expr {
	const type = operandType(x.ctx.bound, e);
	return type?.kind === 'scalar' && x.typeOf(e).kind !== 'object'
		? call(x.helper('asNumericVariant'), [value, str(type.name)])
		: value;
}

/**
 * An operand of arithmetic. An object variable gives its value before the right side runs, and
 * before a Variant is asked for its own; an object in a Variant gives it once both are there.
 */
export function operandValue(
	x: ExpressionTranslator,
	value: Expr,
	e: Expression,
	other: Expression,
	left: boolean,
): Expr {
	if (x.typeOf(e).kind !== 'object' || e.kind === 'NothingLiteral') return value;
	const early = left && callsOut(x.ctx.bound, other);
	return early || x.typeOf(other).kind === 'variant' ? call(x.helper('asVariant'), [value]) : value;
}
