// VBA's comparison operators as TypeScript: the native operator for two typed numbers, two typed
// strings or two Booleans, else a helper of the runtime, told what the operands were declared as
// (a JavaScript number does not say whether it was a Single, a literal or the value of a Variant).
import type { Expression } from 'vba-interpreter/lang';
import { comparisonTyping } from 'vba-interpreter/semantic';
import { VARIANT_OPERATORS } from '../bridge/names';
import { binary, call, str, type Expr } from '../ts/ast';
import type { ExpressionTranslator, TExpr } from './expressions';
import { textOperand, wideNumber } from './numeric-variant';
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

/** An operand, and the expression it was translated from. */
export interface Operand {
	readonly value: TExpr;
	readonly of: Expression;
	/** `value` was read before the comparison, with its numeric subtype. */
	readonly read?: boolean;
}

export class ComparisonTranslator {
	constructor(private readonly x: ExpressionTranslator) {}

	/** `left op right` of two translated operands. */
	compare(op: string, left: Operand, right: Operand): Expr {
		const l = left.value;
		const r = right.value;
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
		if ((numbers && !wideNumber(l.type) && !wideNumber(r.type)) || strings || booleans)
			return binary(native, l.expr, r.expr);
		const args = [this.operand(left, right), this.operand(right, left)];
		if (this.x.ctx.compareText && !numbers) args.push(this.x.helper('vbTextCompare'));
		const typing = this.typing(op, left, right);
		if (typing) args.push(str(typing));
		return call(this.x.helper(VARIANT_OPERATORS[op] as string), args);
	}

	/** A Case comparison uses the branch truth value, not its nullable Variant result. */
	condition(op: string, left: Operand, right: Operand): Expr {
		const result = this.compare(op, left, right);
		return result.kind === 'binary' ? result : call(this.x.helper('isTrue'), [result]);
	}

	/** How a number and a text compare, when the operands may turn out to be one of each. */
	private typing(op: string, left: Operand, right: Operand): string | undefined {
		if (!canMixText(left.value, right.value)) return;
		const typing = comparisonTyping(this.x.ctx.bound, left.of, right.of);
		const equality = op === '=' || op === '<>';
		if (typing === 'string' && equality && (neverANumber(left.of) || neverANumber(right.of)))
			return;
		return typing === true ? 'typed' : typing || undefined;
	}

	/** An operand with its numeric subtype, where the comparison would be another one without it. */
	private operand({ value, of, read }: Operand, other: Operand): Expr {
		const { type } = value;
		if (type.kind === 'variant') return read ? value.expr : textOperand(this.x, of, value.expr);
		if (type.kind !== 'scalar') return value.expr;
		const needed =
			type.name === 'Single'
				? !exactInSingle(other)
				: type.name === 'Double'
					? isUnknown(other.value) && !exactInSingle({ value, of })
					: wideNumber(type) && !comparesAsWide(value, other);
		if (!needed) return value.expr;
		const name = type.name === 'LongPtr' ? 'LongLong' : type.name;
		return call(this.x.helper('asNumericVariant'), [value.expr, str(name)]);
	}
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

/** Text that no number, date or Boolean is written as: each has a digit, or is a word. */
function neverANumber(e: Expression): boolean {
	return e.kind === 'StringLiteral' && !/\d|true|false/i.test(e.value);
}

/** A whole number that is the same as a Single, so its subtype changes no comparison. */
function exactInSingle({ value, of }: Operand): boolean {
	if (of.kind === 'NumberLiteral')
		return Number.isInteger(of.value)
			? Math.abs(of.value) <= SINGLE_WHOLE
			: value.type.kind === 'scalar' && value.type.name === 'Double';
	return value.type.kind === 'scalar' && ['Byte', 'Integer', 'Boolean'].includes(value.type.name);
}

/** Two whole or two equal types compare exactly whatever the JavaScript form of their values. */
function comparesAsWide(value: TExpr, other: Operand): boolean {
	const a = value.type;
	const b = other.value.type;
	if (other.of.kind === 'NumberLiteral' && Number.isInteger(other.of.value)) return true;
	return (
		a.kind === 'scalar' &&
		b.kind === 'scalar' &&
		(a.name === b.name || ['Byte', 'Integer', 'Long', 'Boolean'].includes(b.name))
	);
}
