// Let coercion: what VBA does to a value stored into a variable (or passed to a parameter) of a
// declared type. The translator writes the implicit conversion (`asLong`, `asString`, ...) only where
// it can change the value: a Double stored into a Long rounds half to even, a number stored into
// a String formats, a Variant converts. Same-type stores stay plain.
import type { Expression } from 'vba-interpreter/lang';
import type { StaticType } from 'vba-interpreter/semantic';
import { CONVERSION_OF_TYPE, implicitConversion } from '../bridge/names';
import { call, type Expr } from '../ts/ast';
import type { ExpressionTranslator, TExpr } from './expressions';

/** Width order of the whole-number types: storing into a narrower one may overflow. */
const WIDTH: Readonly<Record<string, number>> = {
	Byte: 1,
	Integer: 2,
	Long: 3,
	LongLong: 4,
	LongPtr: 4,
};

const RANGE: Readonly<Record<string, readonly [number, number]>> = {
	Byte: [0, 255],
	Integer: [-32768, 32767],
	Long: [-2147483648, 2147483647],
};

/** A literal number that fits the target without conversion. */
function fitsLiteral(source: Expression | undefined, target: string): boolean {
	let e = source;
	let sign = 1;
	if (e?.kind === 'Unary' && e.operator === '-') {
		sign = -1;
		e = e.operand;
	}
	if (e?.kind !== 'NumberLiteral') return false;
	const v = sign * e.value;
	const range = RANGE[target];
	if (range) return Number.isInteger(v) && v >= range[0] && v <= range[1];
	return true;
}

/** Whether the expression is arithmetic whose result may overflow a whole-number type. */
const isArithmetic = (e: Expression | undefined): boolean =>
	e?.kind === 'Binary' && ['+', '-', '*', '^'].includes(e.operator);

export function coerce(
	x: ExpressionTranslator,
	v: TExpr,
	target: StaticType,
	source?: Expression,
): Expr {
	if (target.kind !== 'scalar') return v.expr;
	const name = target.enumName !== null ? 'Long' : target.name;
	const convert = (): Expr =>
		call(x.helper(name in CONVERSION_OF_TYPE ? implicitConversion(name) : 'CVar'), [v.expr]);
	if (v.type.kind === 'scalar' && v.type.enumName === null && v.type.name === name) {
		return x.ctx.options.overflowChecks && name in RANGE && isArithmetic(source)
			? convert()
			: v.expr;
	}
	if (fitsLiteral(source, name)) return v.expr;
	switch (name) {
		case 'Byte':
		case 'Integer':
		case 'Long':
		case 'LongLong':
		case 'LongPtr': {
			if (v.cat !== 'int' || v.type.kind !== 'scalar') return convert();
			const from = v.type.enumName !== null ? 'Long' : v.type.name;
			const narrower = (WIDTH[name] ?? 4) < (WIDTH[from] ?? 4);
			return narrower || (x.ctx.options.overflowChecks && isArithmetic(source))
				? convert()
				: v.expr;
		}
		case 'Single':
			return v.cat === 'int' && v.type.kind === 'scalar' && v.type.name !== 'Long'
				? v.expr
				: convert();
		case 'Double':
			return v.cat === 'int' || v.cat === 'float' ? v.expr : convert();
		case 'Currency':
		case 'Decimal':
			return v.cat === 'int' ? v.expr : convert();
		case 'String':
			return v.cat === 'string' ? v.expr : convert();
		case 'Boolean':
			return v.cat === 'boolean' ? v.expr : convert();
		case 'Date':
			return v.cat === 'date' ? v.expr : convert();
		default:
			return convert();
	}
}
