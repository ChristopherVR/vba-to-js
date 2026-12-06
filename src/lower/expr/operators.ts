// Operators ([MS-VBAL] 5.6.9). When both operands are held raw and their declared types fix the
// result type, the operator is plain JavaScript arithmetic followed by the same overflow check the
// runtime applies (`ckInt`, `ckLng`, `ckDbl`); otherwise it is the runtime operator on Values,
// with the `strict` flag and comparison mode the declared types give.
import type {
	BinaryExpression,
	BinaryOperator,
	Expression,
	UnaryExpression,
} from 'vba-interpreter/lang';
import { isVariant, scalarType, type StaticType } from 'vba-interpreter/semantic';
import { bin, lit, not, rtCall, unary } from '../../ir/build';
import type { BinaryOp, JsExpr } from '../../ir/nodes';
import type { Lowering } from '../lowering';
import type { Lowered } from '../repr';

const GENERIC: Readonly<Record<BinaryOperator, string>> = {
	'^': 'pow',
	'*': 'mul',
	'/': 'div',
	'\\': 'idiv',
	Mod: 'mod',
	'+': 'add',
	'-': 'sub',
	'&': 'cat',
	'=': 'eq',
	'<>': 'ne',
	'<': 'lt',
	'>': 'gt',
	'<=': 'le',
	'>=': 'ge',
	Like: 'like',
	Is: 'is',
	And: 'and',
	Or: 'or',
	Xor: 'xor',
	Eqv: 'eqv',
	Imp: 'imp',
};
const ARITH = new Set<BinaryOperator>(['+', '-', '*', '/', '\\', 'Mod']);
const STRICT = new Set<BinaryOperator>([
	'+',
	'-',
	'*',
	'/',
	'\\',
	'Mod',
	'And',
	'Or',
	'Xor',
	'Eqv',
	'Imp',
]);
const COMPARE: Readonly<Partial<Record<BinaryOperator, BinaryOp>>> = {
	'=': '===',
	'<>': '!==',
	'<': '<',
	'>': '>',
	'<=': '<=',
	'>=': '>=',
};
const CHECK: Readonly<Record<number, string>> = { 2: 'ckInt', 3: 'ckLng', 5: 'ckDbl' };
const BOOLEAN = scalarType('Boolean');
const STRING = scalarType('String');
const DOUBLE = scalarType('Double');

const isNum = (l: Lowered): boolean =>
	l.repr.kind === 'raw' && (l.repr.vt === 2 || l.repr.vt === 3 || l.repr.vt === 5);
const isInt = (l: Lowered): boolean =>
	l.repr.kind === 'raw' && (l.repr.vt === 2 || l.repr.vt === 3);
const rawVt = (l: Lowered): number => (l.repr.kind === 'raw' ? l.repr.vt : -1);

/** The raw VT of a numeric result type (2, 3 or 5), else -1. */
function numericVt(t: StaticType): number {
	return t.kind === 'scalar' && (t.vt === 2 || t.vt === 3 || t.vt === 5) ? t.vt : -1;
}

export class OperatorLowerer {
	constructor(private readonly L: Lowering) {}

	binary(e: BinaryExpression): Lowered {
		const a = this.L.expr(e.left);
		const b = this.L.expr(e.right);
		return this.fast(e, a, b) ?? this.generic(e, a, b);
	}

	unary(e: UnaryExpression): Lowered {
		const a = this.L.expr(e.operand);
		if (e.operator === '+') return a;
		const vt = rawVt(a);
		if (e.operator === '-') {
			if (vt === 2 || vt === 3)
				return raw(rtCall(CHECK[vt] as string, unary('-', a.expr)), vt, a.type);
			if (vt === 5) return raw(bin('-', lit(0), a.expr), 5, a.type);
			const strict = !isVariant(a.type);
			return value(rtCall('neg', this.L.coerce.toValue(a), lit(strict)), this.L.typeOf(e));
		}
		if (vt === 11) return raw(not(a.expr), 11, a.type);
		if (vt === 2 || vt === 3) return raw(unary('~', a.expr), vt, a.type);
		return value(
			rtCall('not', this.L.coerce.toValue(a), lit(!isVariant(a.type))),
			this.L.typeOf(e),
		);
	}

	/** `a op b` for a comparison operator on already lowered operands (Select Case uses it). */
	relation(
		op: '=' | '<>' | '<' | '>' | '<=' | '>=',
		a: Lowered,
		b: Lowered,
		typed: boolean,
	): Lowered {
		return this.compare(COMPARE[op] as BinaryOp, a, b) ?? this.genericRelation(op, a, b, typed);
	}

	/**
	 * Is `e` a typed operand of a comparison ([MS-VBAL] 5.6.9.8.1, as Office applies it): a
	 * declared non-Variant variable, parameter or function result, or a Boolean literal. Number,
	 * String and Date literals and constants are untyped (`v < "9a"` with v = 9 is True).
	 */
	typedOperand(e: Expression): boolean {
		switch (e.kind) {
			case 'NumberLiteral':
			case 'StringLiteral':
			case 'DateLiteral':
			case 'EmptyLiteral':
			case 'NullLiteral':
			case 'NothingLiteral':
				return false;
			case 'Paren':
				return this.typedOperand(e.expression);
			case 'Unary':
				return this.typedOperand(e.operand);
			case 'Name': {
				const k = this.L.ctx.bound.binding(e)?.kind;
				if (k === 'const' || k === 'enumMember' || k === 'libraryConstant') return false;
				return !isVariant(this.L.typeOf(e));
			}
			default:
				return !isVariant(this.L.typeOf(e));
		}
	}

	/** `typed`: compare as declared types rather than as Variants. */
	private genericRelation(op: BinaryOperator, a: Lowered, b: Lowered, typed: boolean): Lowered {
		const text = this.L.ctx.module.options.compareText ? 1 : 0;
		const typedBit = typed ? 2 : 0;
		const v = rtCall(
			GENERIC[op],
			this.L.coerce.toValue(a),
			this.L.coerce.toValue(b),
			lit(text | typedBit),
		);
		return value(v, BOOLEAN);
	}

	private fast(e: BinaryExpression, a: Lowered, b: Lowered): Lowered | null {
		const op = e.operator;
		const result = this.L.typeOf(e);
		if (op === '&' && a.repr.kind === 'raw' && b.repr.kind === 'raw') {
			const s = rtCall('catS', this.L.coerce.toRaw(a, 8), this.L.coerce.toRaw(b, 8));
			return raw(s, 8, STRING);
		}
		const cmp = COMPARE[op];
		if (cmp) return this.compare(cmp, a, b);
		if (ARITH.has(op)) return this.arithmetic(op, a, b, result);
		if (op === 'And' || op === 'Or' || op === 'Xor' || op === 'Eqv' || op === 'Imp') {
			return this.logical(op, a, b);
		}
		return null;
	}

	private arithmetic(
		op: BinaryOperator,
		a: Lowered,
		b: Lowered,
		result: StaticType,
	): Lowered | null {
		if (op === '+' && rawVt(a) === 8 && rawVt(b) === 8) {
			return raw(rtCall('catS', a.expr, b.expr), 8, STRING);
		}
		if (!isNum(a) || !isNum(b)) return null;
		if (op === '/') return raw(rtCall('divN', a.expr, b.expr), 5, DOUBLE);
		const vt = numericVt(result);
		if (vt < 0) return null;
		if (op === '\\' || op === 'Mod') {
			if (!isInt(a) || !isInt(b)) return null;
			const r = rtCall(op === 'Mod' ? 'modN' : 'idivN', a.expr, b.expr);
			return raw(op === 'Mod' ? r : rtCall(CHECK[vt] as string, r), vt, result);
		}
		const jsOp = op as '+' | '-' | '*';
		return raw(rtCall(CHECK[vt] as string, bin(jsOp, a.expr, b.expr)), vt, result);
	}

	private compare(op: BinaryOp, a: Lowered, b: Lowered): Lowered | null {
		if (isNum(a) && isNum(b)) return raw(bin(op, a.expr, b.expr), 11, BOOLEAN);
		if (rawVt(a) === 8 && rawVt(b) === 8) {
			if (!this.L.ctx.module.options.compareText) return raw(bin(op, a.expr, b.expr), 11, BOOLEAN);
			const c = rtCall('cmpS', a.expr, b.expr, lit(true));
			return raw(bin(op, c, lit(0)), 11, BOOLEAN);
		}
		if (rawVt(a) === 11 && rawVt(b) === 11) {
			const n = (l: Lowered): JsExpr => rtCall('boolNum', l.expr);
			return raw(bin(op, n(a), n(b)), 11, BOOLEAN);
		}
		return null;
	}

	private logical(
		op: 'And' | 'Or' | 'Xor' | 'Eqv' | 'Imp',
		a: Lowered,
		b: Lowered,
	): Lowered | null {
		const x = a.expr;
		const y = b.expr;
		if (rawVt(a) === 11 && rawVt(b) === 11) {
			// Both operands are always evaluated (VBA has no short circuit), so no && or ||.
			const asBool = (n: JsExpr): Lowered => raw(bin('!==', n, lit(0)), 11, BOOLEAN);
			switch (op) {
				case 'And':
					return asBool(bin('&', x, y));
				case 'Or':
					return asBool(bin('|', x, y));
				case 'Xor':
					return raw(bin('!==', x, y), 11, BOOLEAN);
				case 'Eqv':
					return raw(bin('===', x, y), 11, BOOLEAN);
				case 'Imp':
					return asBool(bin('|', not(x), y));
			}
		}
		if (!isInt(a) || !isInt(b)) return null;
		const vt = rawVt(a) === 3 || rawVt(b) === 3 ? 3 : 2;
		const t = scalarType(vt === 3 ? 'Long' : 'Integer');
		switch (op) {
			case 'And':
				return raw(bin('&', x, y), vt, t);
			case 'Or':
				return raw(bin('|', x, y), vt, t);
			case 'Xor':
				return raw(bin('^', x, y), vt, t);
			case 'Eqv':
				return raw(unary('~', bin('^', x, y)), vt, t);
			case 'Imp':
				return raw(bin('|', unary('~', x), y), vt, t);
		}
	}

	private generic(e: BinaryExpression, a: Lowered, b: Lowered): Lowered {
		const op = e.operator;
		const fn = GENERIC[op];
		const va = this.L.coerce.toValue(a);
		const vb = this.L.coerce.toValue(b);
		const result = this.L.typeOf(e);
		if (STRICT.has(op)) {
			const strict = !isVariant(a.type) && !isVariant(b.type);
			return value(rtCall(fn, va, vb, lit(strict)), result);
		}
		if (COMPARE[op]) {
			return this.genericRelation(
				op,
				a,
				b,
				this.typedOperand(e.left) || this.typedOperand(e.right),
			);
		}
		if (op === 'Like') {
			return value(rtCall('like', va, vb, lit(this.L.ctx.module.options.compareText)), result);
		}
		if (op === 'Is') {
			return raw(rtCall('toBool', rtCall('is', va, vb)), 11, BOOLEAN);
		}
		return value(rtCall(fn, va, vb), result);
	}
}

function raw(expr: JsExpr, vt: number, type: StaticType): Lowered {
	return { expr, repr: { kind: 'raw', vt: vt as 2 | 3 | 5 | 8 | 11 }, type };
}

/** A runtime operator result: a Value (its VT is left open; the runtime decides it). */
function value(expr: JsExpr, type: StaticType): Lowered {
	return { expr, repr: { kind: 'value', vt: 12 }, type };
}
