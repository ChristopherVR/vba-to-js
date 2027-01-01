// VBA's comparison operators as TypeScript: the native operator for two typed numbers, two typed
// strings or two Booleans, else a helper of the runtime, told what the operands were declared as
// (a JavaScript number does not say whether it was a Single, a literal or the value of a Variant).
import { typingOf } from '../order/comparison-typing';
import type { Expression } from 'vba-interpreter/lang';
import { VARIANT_OPERATORS } from '../bridge/names';
import { binary, call, castTo, lit, str, type Declared, type Expr } from '../ts/ast';
import { enumLiteral, enumMembers } from './enums';
import type { ExpressionTranslator, TExpr } from './expressions';
import { subtypeOf, textOperand } from './numeric-variant';
import { wideNumber } from './wide';
import { isNumber } from './types';

const RELATIONS: Readonly<Record<string, string>> = {
	'=': '===',
	'<>': '!==',
	'<': '<',
	'<=': '<=',
	'>': '>',
	'>=': '>=',
};

/** The largest whole number below which every whole number is a Single. */
const SINGLE_WHOLE = 2 ** 24;

export class ComparisonTranslator {
	constructor(private readonly x: ExpressionTranslator) {}

	/** `left op right` of two translated operands. */
	compare(op: string, l: TExpr, r: TExpr): Expr {
		const numbers = isNumber(l.cat) && isNumber(r.cat);
		const strings =
			l.cat === 'string' &&
			r.cat === 'string' &&
			!this.x.ctx.compareText &&
			!this.x.ctx.facts.usesByteStrings;
		const booleans = l.cat === 'boolean' && r.cat === 'boolean' && (op === '=' || op === '<>');
		const native = RELATIONS[op] as string;
		// MS-VBAL 5.6.9.5 compares a Single/Double pair as Single, not as JS doubles.
		if (comparesAtSinglePrecision(l, r)) {
			const asSingle = this.x.helper('asSingle');
			return binary(native, call(asSingle, [l.expr]), call(asSingle, [r.expr]));
		}
		if ((numbers && !wideNumber(l.type) && !wideNumber(r.type)) || strings || booleans) {
			const made = binary(native, this.widened(op, l, r), this.asEnum(r, l));
			return native === '===' || native === '!==' ? this.told(made, l, r) : made;
		}
		const args = [this.operand(l, r), this.operand(r, l)];
		if (this.x.ctx.compareText && !numbers) args.push(this.x.helper('vbTextCompare'));
		// The shared binder knows how a number and text compare from what is declared.
		const { bound, module } = this.x.ctx;
		const typing =
			canMixText(l, r) &&
			(module.basic
				? bound.comparisonTyping(l.source, r.source)
				: typingOf(bound, l.source, r.source));
		if (typing === true) {
			if (args.length === 2) args.push(this.x.helper('vbBinaryCompare'));
			args.push(lit('true'));
		} else if (typing && !(typing === 'string' && neverNumeric(op, l, r))) args.push(str(typing));
		return call(this.x.helper(VARIANT_OPERATORS[op] as string), args);
	}

	/** A Case comparison uses the branch truth value, not its nullable Variant result. */
	condition(op: string, l: TExpr, r: TExpr): Expr {
		const result = this.compare(op, l, r);
		return result.kind === 'binary' ? result : call(this.x.helper('isTrue'), [result]);
	}

	/** `5 as number === 6`: TypeScript refuses to compare two constants that cannot be equal. */
	private widened(op: string, l: TExpr, r: TExpr): Expr {
		if ((op !== '=' && op !== '<>') || !this.isConstant(l.source) || !this.isConstant(r.source))
			return this.asEnum(l, r);
		return castTo(l.expr, isNumber(l.cat) ? 'number' : l.cat);
	}

	/** With the type it is made in, for where TypeScript believes another one (ts/narrowing.ts). */
	private told(made: Expr, l: TExpr, r: TExpr): Expr {
		const [left, right] = [this.isConstant(l.source), this.isConstant(r.source)];
		if (left && right) return made;
		const declared = (): Declared => declaredIn(this.x, left ? r : l);
		return {
			...made,
			declared,
			...((left || right) && { constant: left ? 'left' : 'right' }),
		} as Expr;
	}

	/** A number compared with a variable of an Enum type. */
	private asEnum(value: TExpr, other: TExpr): Expr {
		const { bound, types } = this.x.ctx;
		return enumLiteral(bound, types, value.expr, other.type);
	}

	private isConstant(e: Expression): boolean {
		if (e.kind === 'Paren') return this.isConstant(e.expression);
		if (e.kind === 'Unary') return this.isConstant(e.operand);
		if (e.kind.endsWith('Literal')) return true;
		if (e.kind !== 'Name' && e.kind !== 'MemberAccess') return false;
		const kind = this.x.ctx.bound.binding(e)?.kind;
		return kind === 'const' || kind === 'libraryConstant' || kind === 'enumMember';
	}

	/** An operand with its numeric subtype, where the comparison would be another one without it. */
	private operand(value: TExpr, other: TExpr): Expr {
		const type = value.read ? value.type : subtypeOf(this.x, value.source);
		if (type.kind === 'variant')
			return value.read ? value.expr : textOperand(this.x, value.source, value.expr);
		if (type.kind !== 'scalar') return value.expr;
		const needed =
			type.name === 'Single'
				? !exactInSingle(other)
				: type.name === 'Double'
					? isUnknown(other) && !exactInSingle(value)
					: wideNumber(type) && !comparesAsWide(value, other);
		if (!needed) return value.expr;
		const name = type.name === 'LongPtr' ? 'LongLong' : type.name;
		return call(this.x.helper('asNumericVariant'), [value.expr, str(name)]);
	}
}

/** What a number, a text, a Boolean or a value of an Enum was declared as. */
export function declaredIn(x: ExpressionTranslator, { type, cat }: TExpr): Declared {
	const members = enumMembers(x.ctx.bound, type);
	if (members?.size) return { type: x.ctx.types.ts(type), isListed: true, members };
	return { type: isNumber(cat) ? 'number' : cat, isListed: cat === 'boolean' };
}

/** Whether this comparison must narrow both JavaScript numbers to VBA Single precision. */
export function comparesAtSinglePrecision(a: TExpr, b: TExpr): boolean {
	if (a.type.kind !== 'scalar' || b.type.kind !== 'scalar') return false;
	return (
		(a.type.name === 'Single' && b.type.name === 'Double') ||
		(a.type.name === 'Double' && b.type.name === 'Single')
	);
}

/** Can the operands be a text and a number at run time? An object stands for its default value. */
function canMixText(a: TExpr, b: TExpr): boolean {
	const text = (v: TExpr) => v.cat === 'string' || isUnknown(v);
	const number = (v: TExpr) =>
		isNumber(v.cat) || v.cat === 'boolean' || v.cat === 'date' || isUnknown(v);
	return (text(a) && number(b)) || (text(b) && number(a));
}

const isUnknown = ({ cat }: TExpr): boolean => cat === 'variant' || cat === 'object';

/**
 * `=` or `<>` with a text literal that is the text of no number, date or Boolean: a Variant holding
 * one of those differs from it either way, so the comparison needs no word about its operands.
 */
function neverNumeric(op: string, l: TExpr, r: TExpr): boolean {
	if (op !== '=' && op !== '<>') return false;
	return [l.source, r.source].some(
		(e) => e.kind === 'StringLiteral' && !/\p{N}|^(true|false)$/iu.test(e.value.normalize('NFKC')),
	);
}

/** A whole number that is the same as a Single, so its subtype changes no comparison. */
function exactInSingle({ type, source }: TExpr): boolean {
	const name = type.kind === 'scalar' ? type.name : '';
	if (source.kind === 'NumberLiteral')
		return Number.isInteger(source.value)
			? Math.abs(source.value) <= SINGLE_WHOLE
			: name === 'Double';
	return ['Byte', 'Integer', 'Boolean'].includes(name);
}

/** Two whole or two equal types compare exactly whatever the JavaScript form of their values. */
function comparesAsWide({ type: a }: TExpr, { type: b, source }: TExpr): boolean {
	if (source.kind === 'NumberLiteral' && Number.isInteger(source.value)) return true;
	return (
		a.kind === 'scalar' &&
		b.kind === 'scalar' &&
		(a.name === b.name || ['Byte', 'Integer', 'Long', 'Boolean'].includes(b.name))
	);
}
