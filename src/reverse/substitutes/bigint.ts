// BigInt as a Decimal in a Variant: `10n` is `CDec(10)`, `+`, `-`, `*` and comparisons are VBA's own,
// and `/`, `%`, `**` and `<<` go through the support module, as they give whole numbers.
import type * as B from '@babel/types';
import type { ExpressionWriter } from '../expressions';
import { atom, type Out } from '../syntax';

/** The largest Decimal. */
const MAX = 79228162514264337593543950335n;

const ARITHMETIC: ReadonlySet<string> = new Set([
	'+',
	'-',
	'*',
	'/',
	'%',
	'**',
	'<<',
	'>>',
	'&',
	'|',
	'^',
]);

const PROCEDURES: Readonly<Record<string, string>> = {
	'/': 'BigDivide',
	'%': 'BigRemainder',
	'**': 'BigPower',
};

const WARNING =
	'A BigInt is a Decimal: it holds 28 digits, and a larger result raises an Overflow error';

export class BigInts {
	constructor(private readonly x: ExpressionWriter) {}

	isBig(e: B.Node): boolean {
		return this.x.kindOf(e)?.big === true;
	}

	/** Whether an operator gives a BigInt. */
	gives(e: B.BinaryExpression): boolean {
		return ARITHMETIC.has(e.operator) && (this.isBig(e.left) || this.isBig(e.right));
	}

	literal(e: B.BigIntLiteral): Out {
		const value = BigInt(e.value);
		if (value > MAX)
			return this.x.unsupported(
				e,
				'This BigInt is too large for a Decimal, which holds 28 digits: keep it as text',
			);
		this.x.ctx.substituteOnce(e, WARNING);
		return atom(value < 1_000_000_000n ? `CDec(${value})` : `CDec("${value}")`);
	}

	/** `BigInt(x)`, `b.toString()`, or null. */
	call(e: B.CallExpression): Out | null {
		const { callee } = e;
		const [first] = e.arguments;
		if (callee.type === 'Identifier' && callee.name === 'BigInt' && first) {
			if (this.x.proc.lookup('BigInt') || this.x.ctx.imported.has('BigInt')) return null;
			this.x.ctx.substituteOnce(e, WARNING);
			return atom(
				`${this.x.ctx.generated.support.call('ToBigInt')}(${this.x.text(first as B.Expression)})`,
			);
		}
		if (callee.type !== 'MemberExpression' || callee.computed) return null;
		if (callee.property.type !== 'Identifier' || !this.isBig(callee.object)) return null;
		if (callee.property.name === 'valueOf') return this.x.write(callee.object);
		if (['toString', 'toLocaleString'].includes(callee.property.name) && !first)
			return atom(`CStr(${this.x.text(callee.object)})`);
		return this.x.unsupported(
			e,
			`${callee.property.name} of a BigInt has no VBA form here: use Format$ on it`,
		);
	}

	/** An operator whose result VBA would not keep whole, or null. */
	binary(e: B.BinaryExpression): Out | null {
		if (!this.gives(e) || ['+', '-', '*'].includes(e.operator)) return null;
		if (this.x.isString(e.left) || this.x.isString(e.right)) return null;
		const l = this.x.text(e.left);
		const r = this.x.text(e.right);
		const { support } = this.x.ctx.generated;
		const name = PROCEDURES[e.operator];
		if (name) return atom(`${support.call(name)}(${l}, ${r})`);
		if (e.operator === '<<') return atom(`(${l}) * ${support.call('BigPower')}(CDec(2), ${r})`);
		return this.x.unsupported(e, `${e.operator} of BigInts has no VBA form: a Decimal has no bits`);
	}
}
