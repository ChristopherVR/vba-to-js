// Numbers and `Math` as VBA's: `Math.floor` is `Int`, `Math.round` is `TsSupport.JsRound` and
// `Math.max` is `TsSupport.MaxOf`; `parseInt`, `Number`, `isNaN` and the
// `Number.` functions; `n.toFixed(d)` is `Format$`, `n.toString(radix)` is `CStr`, `Hex$` or `Oct$`.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import type { ExpressionWriter } from '../expressions';
import type { VbaType } from '../types';
import { atom, binaryOut, unaryOut, type Out } from '../syntax';
import { operand } from './value-of';

const NUMBERS = new Set([
	'Byte',
	'Integer',
	'Long',
	'LongLong',
	'Single',
	'Double',
	'Currency',
	'Decimal',
]);

/** Whether a type is one of VBA's numbers. */
export const isNumber = (name: string): boolean => NUMBERS.has(name);

/** `Math.f(x)` that is a VBA function of the same argument. */
const MATH: Readonly<Record<string, string>> = {
	abs: 'Abs',
	floor: 'Int',
	trunc: 'Fix',
	sign: 'Sgn',
	sqrt: 'Sqr',
	log: 'Log',
	exp: 'Exp',
	sin: 'Sin',
	cos: 'Cos',
	tan: 'Tan',
	atan: 'Atn',
};

/** Whether a number is a whole one from 0 that fits a Long, which is all that Hex$ and Oct$ write as JavaScript does. */
function isPositiveLong(at: B.Node): boolean {
	const e = plain(at);
	if (e.type === 'NumericLiteral') return Number.isInteger(e.value) && e.value < 2 ** 31;
	if (e.type === 'BinaryExpression')
		return e.operator === '&' && (isPositiveLong(e.left) || isPositiveLong(e.right));
	if (e.type === 'MemberExpression')
		return !e.computed && e.property.type === 'Identifier' && e.property.name === 'length';
	return (
		e.type === 'CallExpression' &&
		e.callee.type === 'MemberExpression' &&
		e.callee.property.type === 'Identifier' &&
		/^(?:charCodeAt|codePointAt)$/.test(e.callee.property.name)
	);
}

export class NumberFunctions {
	constructor(
		private readonly x: ExpressionWriter,
		/** A value as text, the way TypeScript converts it (`String(x)`). */
		private readonly text: (e: B.Expression) => Out,
	) {}

	private get support() {
		return this.x.ctx.generated.support;
	}

	/** A global function (`parseInt(s)`) with a VBA form, unless the program declares the name. */
	global(e: B.CallExpression, name: string, args: readonly B.Expression[]): Out | null {
		if (
			this.x.proc.lookup(name) ||
			this.x.ctx.imported.has(name) ||
			this.x.ctx.info.functions.has(name.toLowerCase())
		)
			return null;
		const a = (i: number): string => this.x.text(args[i] as B.Expression);
		switch (name) {
			case 'parseInt':
				return this.parse(e, args);
			case 'parseFloat':
				return this.parse(e, args.slice(0, 1));
			case 'Number': {
				if (!args[0]) return atom('0');
				const of = operand(this.x, args[0]);
				if (of !== args[0]) return this.global(e, name, [of]);
				if (isPlainNumber(this.x.kindOf(args[0]))) return this.x.write(args[0]);
				this.x.ctx.substitute(
					e,
					'Number(x) is TsSupport.ToNumber(x), which fails on text that is not a number (TypeScript: NaN)',
				);
				return atom(`${this.support.call('ToNumber')}(${a(0)})`);
			}
			case 'String':
				return this.text(args[0] as B.Expression);
			case 'Boolean':
				return atom(`${this.support.call('IsTruthy')}(${a(0)})`);
			case 'isNaN':
				return this.isNaN(args[0] as B.Expression);
			case 'isFinite':
				return this.isFinite(args[0] as B.Expression);
			default:
				return null;
		}
	}

	math(e: B.CallExpression, name: string, args: readonly B.Expression[]): Out {
		const a = (i: number): Out => this.x.write(args[i] as B.Expression);
		const fn = MATH[name];
		if (fn) return atom(`${fn}(${a(0).text})`);
		switch (name) {
			case 'ceil':
				return unaryOut('-', atom(`Int(${unaryOut('-', a(0)).text})`));
			case 'round':
				this.x.ctx.substitute(
					e,
					'Math.round uses a generated VBA helper for finite numbers; JavaScript signed zero is not preserved',
				);
				return atom(`${this.support.call('JsRound')}(${a(0).text})`);
			case 'atan2':
				if (args.length !== 2 || e.arguments.some((arg) => arg.type === 'SpreadElement'))
					return this.x.unsupported(e, 'Math.atan2 needs two scalar numeric arguments');
				this.x.ctx.substitute(
					e,
					'Math.atan2 uses a generated VBA helper for finite numbers; JavaScript signed zero is not preserved',
				);
				return atom(`${this.support.call('JsAtan2')}(${a(0).text}, ${a(1).text})`);
			case 'log1p':
				if (args.length !== 1 || e.arguments.some((arg) => arg.type === 'SpreadElement'))
					return this.x.unsupported(e, 'Math.log1p needs one scalar numeric argument');
				this.x.ctx.substitute(
					e,
					'Math.log1p uses a generated VBA helper for finite numbers greater than -1; JavaScript signed zero is not preserved',
				);
				return atom(`${this.support.call('JsLog1p')}(${a(0).text})`);
			case 'expm1':
				if (args.length !== 1 || e.arguments.some((arg) => arg.type === 'SpreadElement'))
					return this.x.unsupported(e, 'Math.expm1 needs one scalar numeric argument');
				this.x.ctx.substitute(
					e,
					'Math.expm1 uses a generated VBA helper for finite numbers and representable results; JavaScript signed zero is not preserved',
				);
				return atom(`${this.support.call('JsExpm1')}(${a(0).text})`);
			case 'cbrt':
				if (args.length !== 1 || e.arguments.some((arg) => arg.type === 'SpreadElement'))
					return this.x.unsupported(e, 'Math.cbrt needs one scalar numeric argument');
				this.x.ctx.substitute(
					e,
					'Math.cbrt uses a generated VBA helper for finite numbers; JavaScript signed zero is not preserved',
				);
				return atom(`${this.support.call('JsCbrt')}(${a(0).text})`);
			case 'log2':
				return binaryOut('/', atom(`Log(${a(0).text})`), atom('Log(2#)'));
			case 'log10':
				return binaryOut('/', atom(`Log(${a(0).text})`), atom('Log(10#)'));
			case 'fround':
				return atom(`CDbl(CSng(${a(0).text}))`);
			case 'asin':
			case 'acos':
			case 'sinh':
			case 'cosh':
			case 'tanh':
			case 'asinh':
			case 'acosh':
			case 'atanh':
			case 'clz32': {
				const helper = `Js${name[0]!.toUpperCase()}${name.slice(1)}`;
				return atom(`${this.support.call(helper)}(${a(0).text})`);
			}
			case 'pow':
				return binaryOut('^', a(0), a(1));
			case 'random':
				this.x.ctx.substitute(
					e,
					'Math.random is Rnd: call Randomize once for a different sequence each run',
				);
				return atom('Rnd');
			case 'max':
			case 'min': {
				// MaxOf and MinOf look inside arrays, so a spread array is passed whole.
				this.x.sub.spread.flatten(args);
				const list = this.x.calls.args(args);
				return atom(`${this.support.call(name === 'max' ? 'MaxOf' : 'MinOf')}(${list})`);
			}
			case 'imul':
				return atom(`${this.support.call('JsImul')}(${a(0).text}, ${a(1).text})`);
			case 'hypot':
				this.x.ctx.substitute(
					e,
					'Math.hypot uses a generated VBA helper for finite numeric operands and results',
				);
				return atom(`${this.support.call('JsHypot')}(${this.hypotArgs(args)})`);
			default:
				return this.x.unsupported(
					e,
					`Math.${name} has no VBA function: write it with the functions VBA has (Atn, Log, Exp, Sqr)`,
				);
		}
	}

	/** The numbers, or one array of them where some are spread. */
	private hypotArgs(args: readonly B.Node[]): string {
		if (!args.some((a) => a.type === 'SpreadElement')) return this.x.calls.args(args);
		const all = { type: 'ArrayExpression', elements: [...args] } as B.ArrayExpression;
		return this.x.sub.spread.array(all).text;
	}

	number(name: string, args: readonly B.Expression[]): Out | null {
		const v = (): string => this.x.text(args[0] as B.Expression);
		switch (name) {
			case 'isInteger':
				return atom(`${this.support.call('IsInteger')}(${v()})`);
			case 'isFinite':
			case 'isNaN':
				return name === 'isNaN'
					? this.isNaN(args[0] as B.Expression)
					: this.isFinite(args[0] as B.Expression);
			default:
				return null;
		}
	}

	/** `parseInt(s, radix)` and `parseFloat(s)`: the number that a text starts with. */
	private parse(e: B.CallExpression, args: readonly B.Expression[]): Out {
		const c = e.callee.type === 'MemberExpression' ? e.callee.property : e.callee;
		const isWhole = c.type === 'Identifier' && c.name === 'parseInt';
		const [value, radix] = args;
		if (!value) return atom('0');
		const isTen = radix?.type === 'NumericLiteral' && radix.value === 10;
		if (isWhole && (!radix || isTen) && isPlainNumber(this.x.kindOf(value)))
			return atom(`Fix(${this.x.text(value)})`);
		const name = isWhole ? 'ParseInt' : 'ParseFloat';
		this.x.ctx.substitute(
			e,
			`${isWhole ? 'parseInt' : 'parseFloat'} is TsSupport.${name}: text that is not a number gives 0 (TypeScript: NaN)`,
		);
		return atom(`${this.support.call(name)}(${args.map((a) => this.x.text(a)).join(', ')})`);
	}

	/** `isFinite(n)`: Infinity is written as the largest number. */
	private isFinite(e: B.Expression): Out {
		return atom(`${this.support.call('IsFinite')}(${this.x.text(e)})`);
	}

	/** `isNaN(n)`: a Double is always a number in VBA. */
	private isNaN(e: B.Expression): Out {
		const text = this.x.text(e);
		if (isPlainNumber(this.x.kindOf(e))) return unaryOut('Not', atom(`IsNumeric(${text})`));
		return atom(`${this.support.call('IsNotNumber')}(${text})`);
	}

	/** `n.toFixed(2)`, `n.toString()`. */
	method(name: string, o: B.Expression, args: readonly B.Expression[]): Out | null {
		if (name === 'toFixed') {
			const argument = args[0];
			const digits = argument?.type === 'NumericLiteral' ? Math.trunc(argument.value) : 0;
			if (argument && argument.type !== 'NumericLiteral')
				return atom(`${this.support.call('ToFixed')}(${this.x.text(o)}, ${this.x.text(argument)})`);
			if (!(digits >= 0 && digits <= 100))
				return this.x.unsupported(argument ?? o, 'toFixed takes a digit count from 0 to 100');
			const pattern = digits > 0 ? `0.${'0'.repeat(digits)}` : '0';
			return atom(`Format$(${this.x.text(o)}, "${pattern}")`);
		}
		if (name === 'toPrecision' || name === 'toExponential') {
			if (!args[0]) return null;
			const helper = name === 'toPrecision' ? 'ToPrecision' : 'ToExponential';
			return atom(`${this.support.call(helper)}(${this.x.text(o)}, ${this.x.text(args[0])})`);
		}
		if (name === 'toString') {
			const radix =
				args[0]?.type === 'NumericLiteral' ? args[0].value : args.length === 0 ? 10 : null;
			if (radix === 10) return this.text(o);
			const isPlain = isPositiveLong(o);
			if (radix === 16 && isPlain) return atom(`LCase$(Hex$(${this.x.text(o)}))`);
			if (radix === 8 && isPlain) return atom(`Oct$(${this.x.text(o)})`);
			const baseArg = args[0] ? this.x.text(args[0]) : '10';
			return atom(`${this.support.call('IntToRadix')}(${this.x.text(o)}, ${baseArg})`);
		}
		return null;
	}
}

/** A value known to be a number, and not `number | undefined`. */
const isPlainNumber = (t: VbaType | null): boolean =>
	!!t && isNumber(t.name) && !t.array && !t.list && !t.missing && !t.big;
