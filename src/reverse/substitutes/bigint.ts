// BigInt of any size (support-bigint.ts): a literal of up to 28 digits is a Decimal, `CDec(10)`, and
// every operator is a procedure of the support module, which goes on with an array of digits where
// a Decimal ends. Comparisons take a number on one side, as TypeScript's do.
import type * as B from '@babel/types';
import type { ExpressionWriter } from '../expressions';
import { atom, binaryOut, PREC, unaryOut, type Out } from '../syntax';
import { BIGINT, typeNamed, type VbaType } from '../types';

/** The first number a Decimal of 28 digits does not hold. */
const LIMIT = 10n ** 28n;

const PROCEDURES: Readonly<Record<string, string>> = {
	'+': 'BigAdd',
	'-': 'BigSubtract',
	'*': 'BigMultiply',
	'/': 'BigDivide',
	'%': 'BigRemainder',
	'**': 'BigPower',
	'<<': 'BigShift',
};

const BITS: ReadonlySet<string> = new Set(['&', '|', '^']);

const ORDER: ReadonlySet<string> = new Set(['<', '<=', '>', '>=']);

const WARNING =
	'A BigInt is a Decimal up to 28 digits and an array of its bits past that; the Big procedures of the support module do its arithmetic';

export class BigInts {
	constructor(private readonly x: ExpressionWriter) {}

	private make(procedure: string, ...args: string[]): Out {
		return atom(`${this.x.ctx.generated.support.call(procedure)}(${args.join(', ')})`);
	}

	isBig(e: B.Node): boolean {
		return this.x.kindOf(e)?.big === true;
	}

	/** Whether an operator gives a BigInt. */
	gives(e: B.BinaryExpression): boolean {
		return (
			(e.operator === '>>' || e.operator in PROCEDURES || BITS.has(e.operator)) &&
			(this.isBig(e.left) || this.isBig(e.right))
		);
	}

	literal(e: B.BigIntLiteral): Out {
		const value = BigInt(e.value);
		this.x.ctx.substituteOnce(e, WARNING);
		if (value >= LIMIT) return this.make('ToBigInt', `"${value}"`);
		return atom(value < 1_000_000_000n ? `CDec(${value})` : `CDec("${value}")`);
	}

	/** Whether `BigInt` names the global. */
	private isGlobal(e: B.Node): boolean {
		return (
			e.type === 'Identifier' &&
			e.name === 'BigInt' &&
			!this.x.proc.lookup('BigInt') &&
			!this.x.ctx.imported.has('BigInt') &&
			!this.x.ctx.info.functions.has('bigint')
		);
	}

	/** `BigInt(x)`, `BigInt.asIntN(64, x)`, `b.toString()`, or null. */
	call(e: B.CallExpression): Out | null {
		const { callee } = e;
		const args = e.arguments as B.Expression[];
		const [first, second] = args;
		if (this.isGlobal(callee) && first) {
			this.x.ctx.substituteOnce(e, WARNING);
			return this.make('ToBigInt', this.x.text(first));
		}
		if (callee.type === 'Identifier' && callee.name === 'Number' && first && this.isBig(first))
			return this.x.proc.lookup('Number') ? null : this.make('BigToNumber', this.x.text(first));
		if (callee.type !== 'MemberExpression' || callee.computed) return null;
		if (callee.property.type !== 'Identifier') return null;
		const { name } = callee.property;
		if (this.isGlobal(callee.object)) {
			if (!first || !second || !['asIntN', 'asUintN'].includes(name)) return null;
			const signed = name === 'asIntN' ? 'True' : 'False';
			return this.make('BigWrap', this.x.text(first), this.x.text(second), signed);
		}
		if (name === 'join') {
			// Join takes no BigInt past 28 digits.
			if (!this.x.kindOf(callee.object)?.list?.big) return null;
			const texts = this.make('BigTexts', this.x.text(callee.object));
			return atom(`Join(${texts.text}, ${first ? this.x.text(first) : '","'})`);
		}
		if (!this.isBig(callee.object)) return null;
		if (name === 'valueOf') return this.x.write(callee.object);
		if (name === 'toString')
			return this.make('BigText', ...[callee.object, ...args].map((a) => this.x.text(a)));
		return this.x.unsupported(
			e,
			`${name} of a BigInt has no VBA form here: use toString, or Format$ on Number(b)`,
		);
	}

	resultType(e: B.CallExpression): VbaType | null {
		const { callee } = e;
		if (callee.type !== 'MemberExpression' || callee.computed) return null;
		if (callee.property.type !== 'Identifier') return null;
		if (this.isGlobal(callee.object)) return BIGINT;
		if (!this.isBig(callee.object)) return null;
		return callee.property.name === 'valueOf' ? BIGINT : typeNamed('String');
	}

	/** An operator with a BigInt on one side, or null. */
	binary(e: B.BinaryExpression): Out | null {
		if (e.left.type === 'PrivateName') return null;
		if (!this.isBig(e.left) && !this.isBig(e.right)) return null;
		const { operator } = e;
		if (operator === '+' && (this.x.isString(e.left) || this.x.isString(e.right))) {
			const [l, r] = [e.left, e.right].map((s) => this.x.sub.library.text(s));
			return binaryOut('&', l as Out, r as Out);
		}
		const l = this.x.text(e.left);
		const r = this.x.text(e.right);
		const name = PROCEDURES[operator];
		if (name) return this.make(name, l, r);
		if (operator === '>>') return this.make('BigShift', l, this.make('BigNegate', r).text);
		if (BITS.has(operator)) return this.make('BigBits', l, `"${operator}"`, r);
		if (ORDER.has(operator)) return binaryOut(operator, this.make('BigCompare', l, r), atom('0'));
		if (operator === '===' || operator === '!==') {
			const same = this.make('BigSame', l, r);
			return operator === '===' ? same : unaryOut('Not', same);
		}
		if (operator === '==' || operator === '!=')
			return binaryOut(operator === '==' ? '=' : '<>', this.make('BigCompare', l, r), atom('0'));
		return this.x.unsupported(
			e,
			`${operator} of a BigInt has no meaning: TypeScript raises an error`,
		);
	}

	/** `-b` and `~b`, or null. */
	unary(e: B.UnaryExpression): Out | null {
		if (!['-', '~', '+'].includes(e.operator) || !this.isBig(e.argument)) return null;
		if (
			e.operator === '-' &&
			e.argument.type === 'BigIntLiteral' &&
			BigInt(e.argument.value) < LIMIT
		)
			return { text: `-${this.x.text(e.argument)}`, prec: PREC.neg };
		if (e.operator === '+')
			return this.x.unsupported(e, '+ of a BigInt is an error in TypeScript: use Number(b)');
		return this.make(e.operator === '-' ? 'BigNegate' : 'BigNot', this.x.text(e.argument));
	}

	/** `b++` as a statement, or null. */
	step(e: B.UpdateExpression): string | null {
		if (!this.isBig(e.argument)) return null;
		const target = this.x.text(e.argument);
		return `${target} = ${this.make(e.operator === '++' ? 'BigAdd' : 'BigSubtract', target, 'CDec(1)').text}`;
	}

	/** The value of `b += c`, or null. */
	compound(e: B.AssignmentExpression): string | null {
		const { left, right, loc } = e;
		const operator = e.operator.slice(0, -1);
		const value = { type: 'BinaryExpression', operator, left, right, loc } as B.BinaryExpression;
		return this.gives(value) ? (this.binary(value)?.text ?? null) : null;
	}

	/** The subject of a `switch` on a BigInt in a variable, or null for another one. */
	subject(e: B.Expression): string | null {
		if (!this.isBig(e)) return null;
		const text = this.x.text(e);
		if (/^[A-Za-z_]\w*$/.test(text)) return text;
		const held = this.x.temp('selected', BIGINT);
		this.x.before(() => this.x.st.emit(`${held} = ${text}`));
		return held;
	}

	/** Whether a subject in a variable is a case's value. */
	same(subject: string, test: B.Expression): string {
		return this.make('BigSame', subject, this.x.text(test)).text;
	}

	/** A BigInt as text. */
	text(o: Out): Out {
		return this.make('BigText', o.text);
	}
}
