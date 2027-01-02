// Operators on the way back: `===` is `=` (or `Is` for objects, `Xor` for two Booleans that
// differ), `+` on a string is `&`, `%` is `Mod`, `**` is `^`, `!` is `Not`, a template literal is
// `&` concatenation. Operators VBA lacks (`??`, `typeof`, `in`, shifts, `&&` whose right side must
// not run) go to the substitutes.
import type * as B from '@babel/types';
import type { ExpressionWriter } from './expressions';
import { isPlain } from './shapes';
import { bare } from './substitutes/bare';
import { isNumber } from './substitutes/numbers';
import { ofDates } from './substitutes/unknown-dates';
import { ofValues } from './substitutes/value-of';
import { isNumeric } from './sums';
import { wide } from './whole-numbers';
import { PREC, atom, binaryOut, unaryOut, wrap, type Out } from './syntax';

/** JavaScript binary operators and their VBA spelling (`===` and `+` are decided per use). */
const BINARY: Readonly<Record<string, string>> = {
	'-': '-',
	'*': '*',
	'/': '/',
	'%': 'Mod',
	'**': '^',
	'<': '<',
	'<=': '<=',
	'>': '>',
	'>=': '>=',
	'&': 'And',
	'|': 'Or',
	'^': 'Xor',
	'&&': 'And',
	'||': 'Or',
};

/** A literal that Empty is not equal to. */
function isFilled(e: B.Node): boolean {
	switch (e.type) {
		case 'StringLiteral':
			return e.value !== '';
		case 'NumericLiteral':
			return e.value !== 0;
		case 'BooleanLiteral':
			return e.value;
		case 'UnaryExpression':
			return e.operator === '-' && isFilled(e.argument);
		default:
			return false;
	}
}

/** Whether VBA finds a value of another kind equal to a literal: 5 to "5", -1 to True. */
export const isAmbiguous = (e: B.Node): boolean =>
	e.type !== 'StringLiteral' || !Number.isNaN(Number(e.value)) || /^(?:true|false)$/i.test(e.value);

export class OperatorWriter {
	constructor(private readonly x: ExpressionWriter) {}

	template(e: B.TemplateLiteral): Out {
		const parts: Out[] = [];
		e.quasis.forEach((q, i) => {
			const text = q.value.cooked ?? q.value.raw;
			if (text) parts.push(this.x.literal(text));
			const x = e.expressions[i];
			if (x) parts.push(this.x.sub.library.templatePart(x as B.Expression));
		});
		if (parts.length === 0) return atom('""');
		if (parts.length === 1) {
			const only = parts[0] as Out;
			return e.expressions.length === 1 && e.quasis.every((q) => !q.value.raw)
				? atom(`CStr(${only.text})`)
				: only;
		}
		return parts.slice(1).reduce((acc, p) => binaryOut('&', acc, p), parts[0] as Out);
	}

	unary(at: B.UnaryExpression): Out {
		const e = ofValues(this.x, at);
		const moment = /^[-+]$/.test(e.operator) && this.x.sub.dates.number(e.argument);
		if (moment) return e.operator === '+' ? moment : unaryOut('-', moment);
		const big = this.x.sub.bigints.unary(e);
		if (big) return big;
		switch (e.operator) {
			case '-':
				return unaryOut('-', this.x.write(e.argument));
			case '+': {
				const t = this.x.kindOf(e.argument);
				const isNumeric = !!t && isNumber(t.name) && !t.list && !t.array && !t.missing;
				if (!this.x.ctx.handwritten || isNumeric) return this.x.write(e.argument);
				const convert = this.x.ctx.generated.support.call('ToNumber');
				return atom(`${convert}(${this.x.text(e.argument)})`);
			}
			case '!':
				return unaryOut('Not', this.x.sub.conditional.truthy(e.argument));
			case '~':
				return this.x.sub.bits.not(e) ?? unaryOut('Not', this.x.write(e.argument));
			case 'void':
				return atom('Empty');
			default:
				return this.x.sub.unary(e);
		}
	}

	/**
	 * An operand of a sum. VBA keeps more digits of a product than a Double has until the sum is
	 * made, which shows once the product passes 2^53: `(seed * 1103515245 + 12345) % 2147483648`.
	 */
	private rounded(e: B.Expression): Out {
		const out = this.x.write(e);
		const at = bare(e);
		if (at.type !== 'BinaryExpression' || at.operator !== '*') return out;
		const isLarge = (n: B.Node): boolean => {
			const value = this.x.ctx.program.statics.constantValue(n) ?? n;
			return value.type === 'NumericLiteral' && value.value >= 2 ** 20;
		};
		const { left, right } = at;
		if (isLarge(left) === isLarge(right)) return out;
		return atom(`CDbl(${out.text})`);
	}

	/** Whether `+` joins texts. */
	private isText(e: B.BinaryExpression | B.LogicalExpression): boolean {
		return this.x.isString(e.left as B.Expression) || this.x.isString(e.right);
	}

	/** Whether `+` adds numbers for certain. */
	private isSum(e: B.BinaryExpression | B.LogicalExpression): boolean {
		return isNumeric(e.left, this.x) && isNumeric(e.right, this.x);
	}

	/** What `text + value` joins: a value that is no text or number as TypeScript writes it. */
	private joined(e: B.Expression): Out {
		const t = this.x.kindOf(e);
		const plain = t && !t.list && !t.array && (isNumber(t.name) || t.name === 'String');
		return plain ? this.x.write(e) : this.x.sub.library.text(e);
	}

	/**
	 * Whether a value may be undefined where the other one is, or may be, 0, "" or False: VBA finds
	 * Empty equal to those. Null is Nothing, which VBA compares with nothing at all.
	 */
	isLoose(e: B.Expression, other: B.Expression): boolean {
		if (!this.x.ctx.handwritten || isFilled(e) || this.x.types.isForeign(e)) return false;
		const t = this.x.kindOf(e);
		if (isFilled(other)) {
			// (A Variant of which nothing else is known.)
			const isOpen = !!t && isPlain(t) && !t.plain;
			if (!t || t.nul || t.json) return true;
			if (!isOpen && !t.mixed) return false;
			return isAmbiguous(other) || this.x.ctx.program.nullNames.mayBe(e);
		}
		if (!t || isPlain(t) || (t.missing && !t.object)) return true;
		// A Variant that holds an object of a class or a Dictionary.
		if (!t.object && (t.base || t.dict)) return true;
		const at = bare(e);
		return at.type === 'MemberExpression' && this.x.sub.collections.json.isLoose(at);
	}

	/** Whether `a == b` may find values of two kinds equal, which VBA has other rules for. */
	private mixesKinds({ operator, left, right }: B.BinaryExpression | B.LogicalExpression): boolean {
		if (!this.x.ctx.handwritten || !/^[!=]=$/.test(operator)) return false;
		const [a, b] = [left as B.Expression, right].map((n) => this.basic(n));
		if (a && a === b) return false;
		// (Text that is no number equals only text.)
		const isWord = (n: B.Node): boolean => n.type === 'StringLiteral' && !isAmbiguous(n);
		const isList = (n: B.Expression): boolean => !!this.x.kindOf(n)?.array;
		if (isWord(left) && !b) return isList(right);
		return !(isWord(right) && !a && !isList(left as B.Expression));
	}

	/** `text === 2`: two kinds, which VBA would bring to one. (TypeScript refuses it.) */
	neverEqual({ left, right }: Pick<B.BinaryExpression, 'left' | 'right'>): boolean {
		if (!this.x.ctx.handwritten) return false;
		const [a, b] = [left as B.Expression, right].map((n) => this.basic(n));
		return !!a && !!b && a !== b;
	}

	/** Which kind of plain value an expression has for certain. */
	private basic(e: B.Expression): string | null {
		const t = this.x.kindOf(e);
		if (!t || t.nul || t.missing || t.object || t.mixed) return null;
		if (/^(?:String|Boolean)$/.test(t.name)) return t.name;
		return /^(?:Double|Single|Long|LongLong|Integer|Byte|Currency)$/.test(t.name) ? 'Double' : null;
	}

	/** Whether one side of `a === b` may hold a number or a text, which `Is` refuses. */
	private mayBeValue(e: B.BinaryExpression | B.LogicalExpression): boolean {
		if (!this.x.ctx.handwritten) return false;
		return [e.left as B.Expression, e.right].some((n) => {
			if (this.x.isObject(n) || this.x.types.isForeign(n)) return false;
			const t = this.x.kindOf(n);
			return !!t && !t.nul;
		});
	}

	binary(at: B.BinaryExpression | B.LogicalExpression): Out {
		const e = ofDates(this.x, ofValues(this.x, at));
		if (e.left.type === 'PrivateName')
			return this.x.unsupported(
				e,
				'A #private name has no VBA form: use a Private field of the class instead',
			);
		const substituted = this.x.sub.binary(e);
		if (substituted) return substituted;
		const bits = this.x.sub.bits.binary(e);
		if (bits) return bits;
		if (this.x.ctx.handwritten && e.operator === '+' && this.isText(e))
			return binaryOut('&', this.joined(e.left), this.joined(e.right));
		if (this.x.ctx.handwritten && e.operator === '+' && !this.isSum(e)) {
			const add = this.x.ctx.generated.support.call('Add');
			return atom(`${add}(${this.x.text(e.left)}, ${this.x.text(e.right)})`);
		}
		const isSum = this.x.ctx.handwritten && /^[-+]$/.test(e.operator);
		const part = (n: B.Expression): Out => (isSum ? this.rounded(n) : this.x.write(n));
		const [l, r] = wide(e, part(e.left as B.Expression), part(e.right), this.x);
		if (e.operator === '%' && this.x.ctx.handwritten) {
			this.x.ctx.substitute(
				e,
				'Remainder uses Double arithmetic. A zero divisor raises a VBA error',
			);
			const fn = this.x.ctx.generated.support.call('JsRemainder');
			return atom(`${fn}(${l.text}, ${r.text})`);
		}
		switch (e.operator) {
			case '+':
				return binaryOut(this.isText(e) ? '&' : '+', l, r);
			case '===':
			case '==':
			case '!==':
			case '!=': {
				const negated = e.operator.startsWith('!');
				const bool = (n: B.Node): boolean => this.x.kindOf(n)?.name === 'Boolean';
				if (negated && bool(e.left) && bool(e.right)) return binaryOut('Xor', l, r);
				const objects = [e.left as B.Expression, e.right].filter((n) => this.x.isObject(n));
				if (objects.length === 2 || (objects.length && !this.mayBeValue(e))) {
					const is = binaryOut('Is', this.x.asObject(e.left, l), this.x.asObject(e.right, r));
					return negated ? unaryOut('Not', is) : is;
				}
				if (this.mixesKinds(e)) {
					const equal = this.x.ctx.generated.support.call('LooselyEqual');
					const out = atom(`${equal}(${l.text}, ${r.text})`);
					return negated ? unaryOut('Not', out) : out;
				}
				const isLoose =
					this.isLoose(e.left as B.Expression, e.right) ||
					this.isLoose(e.right, e.left as B.Expression);
				if (objects.length || isLoose || this.neverEqual(e)) {
					const same = this.x.ctx.generated.support.call('SameValue');
					const out = atom(`${same}(${l.text}, ${r.text})`);
					return negated ? unaryOut('Not', out) : out;
				}
				return binaryOut(negated ? '<>' : '=', l, r);
			}
			case 'instanceof':
				return { text: `TypeOf ${wrap(l, PREC.compare + 1)} Is ${r.text}`, prec: PREC.compare };
			default: {
				const op = BINARY[e.operator];
				if (!op) return this.x.sub.operator(e, l, r);
				return binaryOut(op, l, r);
			}
		}
	}
}
