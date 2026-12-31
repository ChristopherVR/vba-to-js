// A numeric Variant carries a VBA subtype. Translate only its producing expression
// with subtype information. Ordinary typed assignments keep native TypeScript math.
import { wholeType } from '../order/whole-type';
import type { BinaryExpression, Expression } from 'vba-interpreter/lang';
import type { BoundProcedure, StaticType } from 'vba-interpreter/semantic';
import { VARIANT_OPERATORS } from '../bridge/names';
import { readsValue } from '../order/paren';
import { givesAnyDate } from '../order/wide-date';
import { NUMERIC_TYPES } from '../bridge/types';
import { call, lit, str, type Expr } from '../ts/ast';
import { nullVariant } from './null-text';
import type { ExpressionTranslator } from './expressions';
import { isTyped, operandValue } from './operand-value';
import { currencyValue, extendedValue } from './precision';
import { wideNumber } from './wide';

const VARIANT_RESULTS = new Set([
	'CVar',
	'CDec',
	'Abs',
	'Int',
	'Fix',
	'Round',
	'IIf',
	'Choose',
	'Switch',
]);

export const ARITHMETIC = new Set([
	'+',
	'-',
	'*',
	'/',
	'\\',
	'Mod',
	'^',
	'And',
	'Or',
	'Xor',
	'Eqv',
	'Imp',
]);

/** `'date'` for a number and a Date, both declared, whose sum Excel does not check. */
export const dateMode = (x: ExpressionTranslator, e: BinaryExpression): Expr | undefined =>
	!x.ctx.module.basic && givesAnyDate(x.ctx.bound, e) ? str('date') : undefined;

/** Use the binder's declared operand types for overflow, before any JS optimizations. */
function mode(x: ExpressionTranslator, ...operands: Expression[]): Expr {
	const { bound, module } = x.ctx;
	// `Len(n)` is an Integer and an untyped constant its value, which the binder does not say.
	const typed = (e: Expression) =>
		isTyped(bound, e) || (!module.basic && wholeType(bound, e) !== undefined);
	if (operands.every(typed)) return str('typed');
	return str(operands.some((e) => bound.typeOf(e).kind === 'variant') ? 'variant' : 'object');
}

/**
 * The numeric subtype of an operand: an untyped constant takes it from its initializer, and a
 * public variable of a class has its declared one, where the binder says Variant.
 */
export function subtypeOf(x: ExpressionTranslator, e: Expression): StaticType {
	const binding =
		e.kind === 'Name' || e.kind === 'MemberAccess' ? x.ctx.bound.binding(e) : undefined;
	return binding?.kind === 'const' && !binding.symbol.type
		? x.typeOf(binding.symbol.value)
		: e.kind === 'MemberAccess' && x.typeOf(e).kind === 'variant'
			? x.ctx.objects.typeOf(e)
			: x.typeOf(e);
}

/** Pass a value through a Variant argument, store or arithmetic expression. */
export function variantExpr(x: ExpressionTranslator, e: Expression): Expr {
	if (e.kind === 'Paren')
		return readsValue(x.ctx.bound, e) ? x.expr(e) : variantExpr(x, e.expression);
	if (x.order.result(e)) return tagged(x, e);
	const text = nullVariant(x, e);
	if (text) return text;
	const extended = extendedValue(x, e);
	if (extended) {
		const type = x.typeOf(e);
		return type.kind === 'scalar' && type.name === 'Currency'
			? extended
			: call(x.helper('asNumericVariant'), [extended, str('Double')]);
	}
	if (e.kind === 'Binary' && ARITHMETIC.has(e.operator)) {
		if (x.ctx.facts.doubles.fold(e) !== undefined)
			return call(x.helper('asNumericVariant'), [x.expr(e), str('Double')]);
		const add = e.operator === '+' || e.operator === '-';
		return call(x.helper(VARIANT_OPERATORS[e.operator]!), [
			(add ? currencyValue(x, e.left, x.ctx.bound.typeOf(e.right)) : undefined) ??
				operandValue(x, variantExpr(x, e.left), e.left, e.right, true),
			(add ? currencyValue(x, e.right, x.ctx.bound.typeOf(e.left)) : undefined) ??
				operandValue(x, variantExpr(x, e.right), e.right, e.left, false),
			dateMode(x, e) ?? mode(x, e.left, e.right),
		]);
	}
	if (e.kind === 'Unary') {
		if (e.operator === '+') return variantExpr(x, e.operand);
		if (e.operator === 'Not' && x.typeOf(e.operand).kind === 'array')
			return call(x.helper('vbNotArray'), [x.expr(e.operand)]);
		return call(x.helper(e.operator === '-' ? 'vbNeg' : 'vbNot'), [
			variantExpr(x, e.operand),
			mode(x, e.operand),
		]);
	}
	if (e.kind === 'CallOrIndex') {
		const inv = x.ctx.bound.invocation(e);
		if (
			inv?.kind === 'library' &&
			(VARIANT_RESULTS.has(inv.entry.name) || inv.entry.runtime === 'basicInStr')
		)
			return x.calls.libraries.call(inv, e.args, e, true);
	}
	return tagged(x, e);
}

/** The value of `e` with the numeric subtype its type says. */
function tagged(x: ExpressionTranslator, e: Expression): Expr {
	const value = x.expr(e);
	const type = subtypeOf(x, e);
	if (
		type.kind !== 'scalar' ||
		type.enumName ||
		type.name === 'Long' ||
		!NUMERIC_TYPES.has(type.name)
	)
		return value;
	// An unsuffixed fractional Double already round trips through the native codec.
	if (type.name === 'Double' && e.kind === 'NumberLiteral' && !Number.isInteger(e.value))
		return value;
	return call(x.helper('asNumericVariant'), [value, str(type.name)]);
}

/**
 * A value about to become text. A JavaScript number does not know it was a Single, whose text has
 * 7 digits and not the 15 of a Double, so the subtype goes with it. Any other value keeps `expr`.
 */
export function textOperand(x: ExpressionTranslator, e: Expression, expr?: Expr): Expr {
	return involvesSingle(x, e) ? variantExpr(x, e) : (expr ?? x.expr(e));
}

/** Whether `e` is a Single, or a Variant that arithmetic on a Single produces. */
function involvesSingle(x: ExpressionTranslator, e: Expression): boolean {
	const type = subtypeOf(x, e);
	if (type.kind === 'scalar') return type.name === 'Single';
	if (e.kind === 'Paren') return involvesSingle(x, e.expression);
	// A Variant operand may hold a Single itself.
	const operand = (part: Expression): boolean =>
		involvesSingle(x, part) || (x.ctx.facts.usesSingles && x.typeOf(part).kind === 'variant');
	if (e.kind === 'Unary') return e.operator !== 'Not' && operand(e.operand);
	if (e.kind === 'CallOrIndex') {
		const inv = x.ctx.bound.invocation(e);
		return (
			inv?.kind === 'library' &&
			VARIANT_RESULTS.has(inv.entry.name) &&
			e.args.some((a) => !!a.value && operand(a.value))
		);
	}
	return e.kind === 'Binary' && ARITHMETIC.has(e.operator) && x.ctx.facts.usesSingles;
}

/** Whether an operand of an arithmetic expression, at any depth, is a wide number. */
export function involvesWide(x: ExpressionTranslator, e: Expression): boolean {
	if (wideNumber(subtypeOf(x, e))) return true;
	if (e.kind === 'Paren') return involvesWide(x, e.expression);
	if (e.kind === 'Unary') return involvesWide(x, e.operand);
	return (
		e.kind === 'Binary' &&
		ARITHMETIC.has(e.operator) &&
		(involvesWide(x, e.left) || involvesWide(x, e.right))
	);
}

/** Whether a value of the type can lose digits as a JavaScript number. */
export function losesDigits(t: StaticType): boolean {
	return t.kind === 'variant' || (t.kind === 'array' ? losesDigits(t.element) : wideNumber(t));
}

/** The type the helpers convert by; undefined for a Variant or an array, which know theirs. */
export function exactType(t: StaticType): 'LongLong' | 'Currency' | 'Decimal' | undefined {
	if (t.kind !== 'scalar' || !wideNumber(t)) return undefined;
	return t.name === 'LongPtr' ? 'LongLong' : (t.name as 'LongLong' | 'Currency' | 'Decimal');
}

/** What reading a record's fields exactly needs: their types; undefined when none loses digits. */
export function exactShape(t: StaticType): Expr | undefined {
	if (t.kind === 'array') return exactShape(t.element);
	if (t.kind !== 'udt') return undefined;
	const entries = t.udt.fields.flatMap(({ name, type }) => {
		const inner = exactShape(type);
		if (inner) return [{ name, value: inner }];
		const exact = exactType(type);
		return losesDigits(type) ? [{ name, value: exact ? str(exact) : lit('null') }] : [];
	});
	return entries.length ? { kind: 'object', entries } : undefined;
}

/** JavaScript callers of an exported function expect an ordinary number. */
export function exportedVariant(proc: BoundProcedure): boolean {
	const type = proc.result?.type;
	return (
		proc.isPublic &&
		!proc.module.perInstance &&
		!!type &&
		(type.kind === 'variant' || wideNumber(type))
	);
}

/** What a member of a host object receives: a JavaScript number, or its exact form. */
export function nativeNumber(x: ExpressionTranslator, value: Expr, type: StaticType): Expr {
	if (!x.ctx.options.exactNumbers)
		return type.kind === 'variant' || wideNumber(type)
			? call(x.helper('nativeVariant'), [value])
			: value;
	if (!losesDigits(type)) return value;
	const declared = exactType(type);
	return call(x.helper('hostNumber'), [value, ...(declared ? [str(declared)] : [])]);
}
