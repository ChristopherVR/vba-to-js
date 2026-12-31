// The bitwise operators, which TypeScript does on 32 bits: a fraction is cut off (`x | 0`) and what
// is past 32 bits is dropped, where VBA's rounds and overflows. An operand that a Long holds is
// written as it is, any other through `TsSupport.ToInt32`.
import type * as B from '@babel/types';
import type { ExpressionWriter } from '../expressions';
import { atom, binaryOut, unaryOut, type Out } from '../syntax';
import { bare } from './bare';

const OPERATORS: Readonly<Record<string, string>> = { '&': 'And', '|': 'Or', '^': 'Xor' };
const SHIFTS: ReadonlySet<string> = new Set(['<<', '>>', '>>>']);
const LONG = /^(?:Long|Integer|Byte)$/;

const isBitwise = (operator: string): boolean => operator in OPERATORS || SHIFTS.has(operator);

/** The value of an expression of numbers written out, or null. */
function numberOf(at: B.Node): number | null {
	const e = bare(at);
	if (e.type === 'NumericLiteral') return e.value;
	if (e.type === 'UnaryExpression') {
		const value = numberOf(e.argument);
		if (value === null) return null;
		return e.operator === '-' ? -value : e.operator === '~' ? ~value : null;
	}
	if (e.type !== 'BinaryExpression' || !isBitwise(e.operator)) return null;
	const [l, r] = [numberOf(e.left), numberOf(e.right)];
	if (l === null || r === null) return null;
	switch (e.operator) {
		case '&':
			return l & r;
		case '|':
			return l | r;
		case '^':
			return l ^ r;
		case '<<':
			return l << r;
		case '>>':
			return l >> r;
		default:
			return l >>> r;
	}
}

const isInt32 = (n: number): boolean => (n | 0) === n;

/** A number in VBA: the least Long cannot be written with a minus sign. */
const literal = (n: number): Out =>
	n === -(2 ** 31)
		? atom('&H80000000')
		: n < 0
			? unaryOut('-', literal(-n))
			: atom(n > 2 ** 31 - 1 ? `${n}#` : String(n));

export class Bits {
	/** Whether the values of an enum are being written: its members, named alone, are whole. */
	inEnum = false;

	constructor(private readonly x: ExpressionWriter) {}

	/** Whether an operand is a whole number of 32 bits for certain. */
	private holds(at: B.Node): boolean {
		const e = bare(at);
		const value = numberOf(e);
		if (value !== null) return isInt32(value);
		if (e.type === 'BinaryExpression' && isBitwise(e.operator)) return e.operator !== '>>>';
		if (e.type === 'UnaryExpression' && e.operator === '~') return true;
		if (e.type === 'ConditionalExpression')
			return this.holds(e.consequent) && this.holds(e.alternate);
		if (
			e.type === 'MemberExpression' &&
			e.object.type === 'Identifier' &&
			this.x.ctx.program.enums.has(e.object.name.toLowerCase()) &&
			!this.x.proc.lookup(e.object.name)
		)
			return true;
		if (this.inEnum && e.type === 'Identifier') return true;
		const t = this.x.kindOf(e);
		if (!t || t.list || t.array || t.missing || t.object) return false;
		return LONG.test(t.name) || this.x.ctx.program.enums.has(t.name.toLowerCase());
	}

	private toInt32(e: B.Expression): Out {
		return atom(`${this.x.ctx.generated.support.call('ToInt32')}(${this.x.text(e)})`);
	}

	private operand(at: B.Node): Out {
		const e = at as B.Expression;
		const value = numberOf(e);
		if (value !== null && !isInt32(value)) return literal(value | 0);
		return this.holds(e) ? this.x.write(e) : this.toInt32(e);
	}

	/** Whether VBA works an operator out as a constant, where its operands are constants. */
	isConstant(e: B.UnaryExpression | B.BinaryExpression): boolean {
		if (!this.x.ctx.handwritten) return true;
		if (e.type === 'UnaryExpression') {
			if (e.operator === '+') return this.x.kindOf(e.argument)?.name === 'Double';
			return e.operator !== '~' || this.holds(e.argument);
		}
		if (!isBitwise(e.operator) || numberOf(e) !== null) return true;
		return !SHIFTS.has(e.operator) && this.holds(e.left) && this.holds(e.right);
	}

	/** `~x`, and `~~x`, which cuts the fraction off. */
	not(e: B.UnaryExpression): Out | null {
		if (!this.x.ctx.handwritten) return null;
		const inner = bare(e.argument);
		if (inner.type === 'UnaryExpression' && inner.operator === '~')
			return this.whole(inner.argument);
		return unaryOut('Not', this.operand(e.argument));
	}

	/** What `x | 0` gives. */
	private whole(e: B.Expression): Out {
		return this.holds(e) ? this.x.write(e) : this.toInt32(e);
	}

	binary(e: B.BinaryExpression | B.LogicalExpression): Out | null {
		if (!this.x.ctx.handwritten || e.type === 'LogicalExpression') return null;
		if (!isBitwise(e.operator)) return null;
		const [left, right] = [e.left as B.Expression, e.right];
		const by = numberOf(right);
		if (SHIFTS.has(e.operator)) {
			const value = numberOf(e);
			if (value !== null) return literal(value);
			return this.shift(e.operator, left, right, by);
		}
		if (e.operator !== '&' && by === 0) return this.whole(left);
		return binaryOut(OPERATORS[e.operator] as string, this.operand(left), this.operand(right));
	}

	private shift(operator: string, left: B.Expression, right: B.Expression, by: number | null): Out {
		const { support } = this.x.ctx.generated;
		// (The value of a member of an Enum can call nothing of the project.)
		if (this.inEnum && operator === '<<' && by !== null && (by & 31) < 31)
			return binaryOut('*', this.operand(left), atom(String(2 ** (by & 31))));
		if (operator === '>>' && by !== null) {
			const places = by & 31;
			if (places === 0) return this.whole(left);
			const divisor = binaryOut('^', atom('2'), atom(String(places)));
			return atom(`Int(${binaryOut('/', this.operand(left), divisor).text})`);
		}
		const name = { '<<': 'ShiftLeft', '>>': 'ShiftRight', '>>>': 'ShiftRightZero' }[operator];
		const places = by === null ? this.x.text(right) : String(by & 31);
		return atom(`${support.call(name as string)}(${this.x.text(left)}, ${places})`);
	}
}
