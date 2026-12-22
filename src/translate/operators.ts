// VBA operators as TypeScript. Use native operators where the operand types allow it.
// Keep string + on vbAdd to distinguish it from & during a round trip; use Variant
// helpers for operands that need VBA coercion.
import type {
	BinaryExpression,
	Expression,
	TypeOfExpression,
	UnaryExpression,
} from 'vba-interpreter/lang';
import { VARIANT, type StaticType } from 'vba-interpreter/semantic';
import { FALSE_FOR_NULL, mayBeNull } from './nullable';
import { implicitConversion, VARIANT_OPERATORS } from '../bridge/names';
import { binary, call, id, lit, str, type Expr } from '../ts/ast';
import { ComparisonTranslator } from './comparisons';
import type { ExpressionTranslator, TExpr } from './expressions';
import { isNumber } from './types';
import { ARITHMETIC, subtypeOf, textOperand, variantExpr, wideNumber } from './numeric-variant';

export class OperatorTranslator {
	readonly comparisons: ComparisonTranslator;

	constructor(private readonly x: ExpressionTranslator) {
		this.comparisons = new ComparisonTranslator(x);
	}

	/** The operation must fit its own type before the caller can widen or store it. */
	private checked(e: BinaryExpression | UnaryExpression, result: Expr): Expr {
		// Single arithmetic rounds each result to a Single; JavaScript's has a Double's precision.
		const single = this.x.typeOf(e);
		if (e.kind === 'Binary' && single.kind === 'scalar' && single.name === 'Single')
			return call(this.x.helper(implicitConversion('Single')), [result]);
		if (!(this.x.ctx.options.overflowChecks ?? this.x.proc?.jumps?.trapsErrors)) return result;
		const type = this.x.typeOf(e);
		if (e.kind === 'Binary' && type.kind === 'scalar' && type.name === 'Double')
			return call(this.x.helper('finishDouble'), [result]);
		if (type.kind !== 'scalar' || !['Byte', 'Integer', 'Long'].includes(type.name)) return result;
		return call(this.x.helper(implicitConversion(type.name)), [result]);
	}

	private quotient(e: BinaryExpression, result: Expr): Expr {
		const type = this.x.typeOf(e);
		return type.kind === 'scalar' && type.name === 'Single' ? this.checked(e, result) : result;
	}

	private helperCall(op: string, args: Expr[]): Expr {
		return call(this.x.helper(VARIANT_OPERATORS[op] as string), args);
	}

	private isSingle({ type }: TExpr): boolean {
		return type.kind === 'scalar' && type.name === 'Single';
	}

	private tagged(v: TExpr): Expr {
		return call(this.x.helper('asNumericVariant'), [v.expr, str('Single')]);
	}

	/** `vbTextCompare` for `Like` in an Option Compare Text module. */
	private compareArgs(l: TExpr, r: TExpr): Expr[] {
		return this.x.ctx.compareText &&
			((l.cat !== 'int' && l.cat !== 'float') || (r.cat !== 'int' && r.cat !== 'float'))
			? [l.expr, r.expr, this.x.helper('vbTextCompare')]
			: [l.expr, r.expr];
	}

	unary(e: UnaryExpression): Expr {
		if (wideNumber(subtypeOf(this.x, e.operand))) return variantExpr(this.x, e);
		const v = this.operand(e.operand);
		switch (e.operator) {
			case '+':
				return v.expr;
			case '-':
				return isNumber(v.cat)
					? this.checked(e, { kind: 'unary', op: '-', operand: v.expr })
					: call(this.x.helper('vbNeg'), [v.expr, ...(v.cat === 'object' ? [str('typed')] : [])]);
			case 'Not':
				if (this.x.typeOf(e.operand).kind === 'array')
					return call(this.x.helper('vbNotArray'), [v.expr]);
				if (v.cat === 'boolean') return { kind: 'unary', op: '!', operand: v.expr };
				if (isByte(v.type)) {
					// The complement of a Byte is a Byte; JavaScript's has 32 bits.
					const byte = call(this.x.helper('asNumericVariant'), [v.expr, str('Byte')]);
					return call(this.x.helper('nativeVariant'), [
						call(this.x.helper('vbNot'), [byte, str('typed')]),
					]);
				}
				if (v.cat === 'int') return { kind: 'unary', op: '~', operand: v.expr };
				return call(this.x.helper('vbNot'), [
					v.expr,
					...(v.cat === 'object' ? [str('typed')] : []),
					...(v.cat === 'string' && this.isTyped(v) ? [str('strict')] : []),
				]);
		}
	}

	binary(e: BinaryExpression): Expr {
		if (e.operator === '&') return this.concat(e);
		if (
			ARITHMETIC.has(e.operator) &&
			(wideNumber(subtypeOf(this.x, e.left)) || wideNumber(subtypeOf(this.x, e.right)))
		) {
			const value = variantExpr(this.x, e);
			const result = this.x.typeOf(e);
			// A division with a wide operand returns a Double. A tagged whole
			// Double must become a primitive before a native equality check.
			return result.kind === 'scalar' && !wideNumber(result)
				? call(this.x.helper('nativeVariant'), [value])
				: value;
		}
		const native = FALSE_FOR_NULL.has(e.operator);
		const l = this.operand(e.left, native);
		const r = this.operand(e.right, native);
		const folded = this.x.ctx.facts.doubles.fold(e);
		if (folded !== undefined) return this.constant(e, l.expr, r.expr, folded);
		const numbers = isNumber(l.cat) && isNumber(r.cat);
		// What a Variant holds decides whether a Single is widened, or read as its decimal text.
		const args = [l, r].map((v) => (!numbers && this.isSingle(v) ? this.tagged(v) : v.expr));
		// The default value of a declared object overflows as a declared number does.
		if (
			['+', '-', '*'].includes(e.operator) &&
			(l.cat === 'object' || r.cat === 'object') &&
			l.cat !== 'variant' &&
			r.cat !== 'variant'
		)
			args.push(str('strict'));
		// A typed Date outside the representable year range raises error 6 before assignment.
		if (
			(e.operator === '+' || e.operator === '-') &&
			(l.cat === 'date' || r.cat === 'date') &&
			this.x.ctx.bound.typeOf(e.left).kind !== 'variant' &&
			this.x.ctx.bound.typeOf(e.right).kind !== 'variant'
		)
			return this.helperCall(e.operator, [l.expr, r.expr, str('typed')]);
		switch (e.operator) {
			case '+':
				if (numbers) return this.checked(e, binary('+', l.expr, r.expr));
				return this.helperCall('+', args);
			case '/':
				// `/` by zero is error 11 in VBA (JavaScript gives Infinity): native only for a literal.
				if (!numbers) return this.helperCall('/', args);
				return nonZeroLiteral(e.right)
					? this.checked(e, binary('/', l.expr, r.expr))
					: this.quotient(e, this.helperCall('/', args));
			case '-':
			case '*':
				return numbers
					? this.checked(e, binary(e.operator, l.expr, r.expr))
					: this.helperCall(e.operator, args);
			case '^':
				// The VBA runtime reports invalid powers (e.g. a negative base with a fractional exponent).
				return numbers &&
					e.right.kind === 'NumberLiteral' &&
					Number.isInteger(e.right.value) &&
					e.right.value >= 0
					? this.checked(e, binary('**', l.expr, r.expr))
					: this.helperCall('^', args);
			case '\\':
				return this.helperCall('\\', [l.expr, r.expr]);
			case 'Mod':
				return l.cat === 'int' && r.cat === 'int' && nonZeroLiteral(e.right)
					? binary('%', l.expr, r.expr)
					: this.helperCall('Mod', [l.expr, r.expr]);
			case '=':
			case '<>':
			case '<':
			case '<=':
			case '>':
			case '>=':
				return this.comparisons.compare(e.operator, l, r);
			case 'Is':
				return this.helperCall('Is', [l.expr, r.expr]);
			case 'Like':
				return this.helperCall('Like', this.compareArgs(l, r));
			case 'And':
			case 'Or':
			case 'Xor':
				return this.logical(e, l, r);
			default:
				// Eqv and Imp of two Bytes complement 8 bits, not the 32 of a JavaScript number.
				if (isByte(l.type) && isByte(r.type))
					return call(this.x.helper('nativeVariant'), [variantExpr(this.x, e)]);
				return this.bitwise(e.operator, l, r);
		}
	}

	/** Preserve the expression for reverse translation. Only mark operations where
	 * rounding the two child results to JS numbers would change the answer. */
	private constant(e: BinaryExpression, left: Expr, right: Expr, folded: number): Expr {
		const operand = (part: Expression): number => {
			while (part.kind === 'Paren') part = part.expression;
			return part.kind === 'NumberLiteral' ? part.value : this.x.ctx.facts.doubles.fold(part)!;
		};
		const a = operand(e.left);
		const b = operand(e.right);
		const op = e.operator;
		const native = op === '+' ? a + b : op === '-' ? a - b : op === '*' ? a * b : a / b;
		const expr = binary(op, left, right);
		if (native === folded) return expr;
		return call(this.x.helper('foldedDouble'), [
			expr,
			lit(Number.isFinite(native) ? String(native) : 'null'),
			lit(String(folded)),
		]);
	}

	private logical(e: BinaryExpression, l: TExpr, r: TExpr): Expr {
		// A comparison or library call on the right can raise even when the left
		// already determines the Boolean result. VBA evaluates both operands.
		if (l.cat === 'boolean' && r.cat === 'boolean' && e.operator === 'Xor')
			return binary('!==', l.expr, r.expr);
		if (l.cat === 'int' && r.cat === 'int') {
			return binary(e.operator === 'And' ? '&' : e.operator === 'Or' ? '|' : '^', l.expr, r.expr);
		}
		return this.bitwise(e.operator, l, r);
	}

	/** `And`, `Or`, ... of other operands. A typed String is no Boolean, whatever it spells. */
	private bitwise(op: string, l: TExpr, r: TExpr): Expr {
		const text = (v: TExpr) => v.cat === 'string' || v.cat === 'object';
		const strict = (text(l) || text(r)) && this.isTyped(l) && this.isTyped(r);
		// The default value of an object has a type of its own, which the result keeps.
		const mode = l.cat === 'object' || r.cat === 'object' ? 'typed' : 'strict';
		return this.helperCall(op, [l.expr, r.expr, ...(strict ? [str(mode)] : [])]);
	}

	/** Whether VBA knows the type too: `UCase(x)` is a Variant, though always text here. */
	private isTyped(v: TExpr): boolean {
		return v.cat !== 'variant' && this.x.ctx.bound.typeOf(v.source).kind !== 'variant';
	}

	/** An operand; one that may be Null is a Variant to all but the comparisons that say False. */
	private operand(e: Expression, native = false): TExpr {
		const v = this.x.value(e);
		if (native || v.cat === 'variant' || !mayBeNull(this.x.ctx.bound, e)) return v;
		let inner = e;
		while (inner.kind === 'Paren') inner = inner.expression;
		// A native comparison would have lost the Null already.
		const expr =
			inner.kind === 'Binary' && FALSE_FOR_NULL.has(inner.operator)
				? this.comparisons.compare(
						inner.operator,
						this.operand(inner.left),
						this.operand(inner.right),
					)
				: variantExpr(this.x, e);
		return { ...v, expr, type: VARIANT, cat: 'variant' };
	}

	/** `a & b & c`: keep Null and binary strings out of JS template literals. */
	private concat(e: BinaryExpression): Expr {
		const parts: Expression[] = [];
		const flatten = (n: Expression): void => {
			if (n.kind === 'Binary' && n.operator === '&') {
				flatten(n.left);
				flatten(n.right);
			} else parts.push(n);
		};
		flatten(e);
		const values = parts.map((p) => this.x.value(p));
		if (
			this.x.ctx.facts.usesByteStrings ||
			values.some((v) => v.cat === 'variant' || v.cat === 'object' || v.cat === 'array') ||
			parts.some((p) => mayBeNull(this.x.ctx.bound, p))
		) {
			return call(
				this.x.helper('Concat'),
				parts.map((p) => textOperand(this.x, p)),
			);
		}
		const text = values.map((v, i) =>
			v.cat === 'string' || v.cat === 'int'
				? v.expr
				: call(this.x.helper('asString'), [textOperand(this.x, parts[i] as Expression)]),
		);
		const [left, right] = text;
		// Plain template text would merge two literals or drop an empty operand.
		// Keep those operands explicit so reversing the result can reconstruct the &.
		if (
			left &&
			right &&
			text.length === 2 &&
			((left.kind === 'str' && (left.value === '' || right.kind === 'str')) ||
				(right.kind === 'str' && right.value === ''))
		) {
			return { kind: 'template', parts: [left, right] };
		}
		const template: (string | Expr)[] = [];
		for (const t of text) {
			if (t.kind === 'str') template.push(t.value);
			else template.push(t);
		}
		return { kind: 'template', parts: mergeText(template) };
	}

	/** `TypeOf x Is T`: test project classes and their implementers, or a named host type. */
	typeOf(e: TypeOfExpression): Expr {
		const v = this.x.expr(e.expression);
		if (e.type.name.toLowerCase() === 'object') {
			// Translated user-defined records are plain objects, not VBA class instances.
			const args = this.x.typeOf(e.expression).kind === 'udt' ? [v, lit('true')] : [v];
			return call(this.x.helper('vbTypeOfObject'), args);
		}
		const ctx = this.x.ctx;
		const name = str(e.type.parts.map((part) => part.name).join('.') || e.type.name);
		const target = ctx.bound.module(e.type.name.replace(/^vbaproject\./i, ''));
		if (!target || target.kind !== 'class') return call(this.x.helper('vbTypeOfNamed'), [v, name]);
		const classes = ctx.bound.modules.filter(
			(module) => module === target || module.implements.includes(target),
		);
		return call(this.x.helper('vbTypeOfProject'), [
			v,
			name,
			{
				kind: 'array',
				items: classes.map(({ name }) =>
					ctx.isOther(name) ? ctx.imports.fromModule(name, name) : id(name),
				),
			},
		]);
	}
}

const isByte = (t: StaticType): boolean => t.kind === 'scalar' && t.name === 'Byte';

const nonZeroLiteral = (e: Expression): boolean => e.kind === 'NumberLiteral' && e.value !== 0;

/** Joins adjacent text parts of a template. */
function mergeText(parts: (string | Expr)[]): (string | Expr)[] {
	const out: (string | Expr)[] = [];
	for (const p of parts) {
		const last = out[out.length - 1];
		if (typeof p === 'string' && typeof last === 'string') out[out.length - 1] = last + p;
		else out.push(p);
	}
	return out;
}
