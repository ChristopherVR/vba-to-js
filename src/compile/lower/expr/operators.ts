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
import {
	currencyConversion,
	currencyExpression,
	doubleExpression,
	isVariant,
	scalarType,
	type DoublePlan,
	type StaticType,
} from 'vba-interpreter/semantic';
import type { Typing } from '../../../order/comparison-typing';
import { COMPARISON_TYPINGS } from '../../abi/comparison';
import { callsCode, callsIn, isPlain, leftWaits } from '../../../order/deferred';
import { wholeType } from '../../../order/whole-type';
import { givesAnyDate } from '../../../order/wide-date';
import { assign, bin, lit, not, rtCall, seq, unary } from '../../ir/build';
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
		const { ctx } = this.L;
		if (ctx.module.basic || !leftWaits(ctx.bound, e)) return this.operation(e);
		// A variable on the left is read once the calls on the right have run.
		const { before, result } = this.L.order.after(callsIn(ctx.bound, e.right), () =>
			this.operation(e),
		);
		return { ...result, expr: seq(...before, result.expr) };
	}

	private operation(e: BinaryExpression): Lowered {
		// Keep VBA's intermediate precision up to the edge of a constant subtree.
		const folded = this.L.ctx.program.doubles.fold(e);
		if (folded !== undefined) return raw(lit(folded), 5, DOUBLE);
		const extended = this.extended(e);
		if (extended) return extended;
		const add = e.operator === '+' || e.operator === '-';
		const a =
			(add ? this.currency(e.left, this.L.typeOf(e.right)) : undefined) ?? this.L.expr(e.left);
		const b =
			(add ? this.currency(e.right, this.L.typeOf(e.left)) : undefined) ?? this.L.expr(e.right);
		const fast = this.fast(e, a, b);
		if (fast) return fast;
		if (e.operator === 'Is' || !this.readLater(e, a)) return this.generic(e, a, b);
		// The default member of an object in a Variant is read once both operands are evaluated.
		const { ctx, held } = this.L;
		const left = ctx.declare(ctx.temp('left'));
		const right = ctx.declare(ctx.temp('right'));
		const result = this.generic(e, { ...a, expr: left }, { ...b, expr: right });
		return {
			...result,
			expr: seq(assign(left, held.lend(a.expr, [e.right])), assign(right, b.expr), result.expr),
		};
	}

	/** Whether the left operand may be an object in a Variant, and the right one runs code. */
	private readLater(e: BinaryExpression, left: Lowered): boolean {
		if (this.L.ctx.module.basic || left.simple || left.repr.kind !== 'value') return false;
		return isVariant(left.type) && callsCode(this.L.ctx.bound, [e.right]);
	}

	currency(e: Expression, target?: StaticType): Lowered | undefined {
		if (target && (target.kind !== 'scalar' || target.name !== 'Currency')) return;
		const plan = currencyExpression(this.L.ctx.bound, e);
		return plan && this.finishCurrency(plan);
	}

	private finishCurrency(plan: DoublePlan): Lowered {
		return value(rtCall('finishCurrency', this.intermediate(plan)), scalarType('Currency'));
	}

	/** Only operations within a connected Double expression share extended precision.
	 * A leaf follows ordinary lowering, including any checks and asynchronous work. */
	extended(e: Expression): Lowered | undefined {
		const currency = currencyConversion(this.L.ctx.bound, e);
		if (currency) return this.finishCurrency(currency);
		const plan = doubleExpression(this.L.ctx.bound, e);
		if (!plan) return;
		const finish = () => rtCall('finishDouble', this.intermediate(plan));
		const { before, result } = this.L.order.after(this.callsAfterReads(plan), finish);
		return raw(before.length > 0 ? seq(...before, result) : result, 5, DOUBLE);
	}

	/** The operands of `plan` that call something, when a variable before one waits for them. */
	private callsAfterReads(plan: DoublePlan): readonly Expression[] {
		const { bound, module } = this.L.ctx;
		if (module.basic) return [];
		const operands: Expression[] = [];
		const collect = (part: DoublePlan): void => {
			if (part.kind === 'operand') operands.push(part.expression);
			else if (part.kind === 'operation') [part.left, part.right].forEach(collect);
			else collect(part.operand);
		};
		collect(plan);
		const calls = operands.filter((e) => callsCode(bound, [e]));
		const last = calls.length > 0 ? operands.lastIndexOf(calls.at(-1) as Expression) : 0;
		return operands.slice(0, last).some((e) => isPlain(bound, e)) ? calls : [];
	}

	private intermediate(plan: DoublePlan): JsExpr {
		const emit = (part: DoublePlan): JsExpr => {
			switch (part.kind) {
				case 'operand':
					if (part.currency) return rtCall('doubleOperand', this.L.simpleValue(part.expression));
					return this.L.raw(part.expression, 5);
				case 'negate':
					return rtCall('negateDouble', emit(part.operand));
				case 'intrinsic':
					return rtCall('intrinsicDouble', lit(part.name), emit(part.operand));
				case 'operation':
					return rtCall('extendedDouble', emit(part.left), lit(part.operator), emit(part.right));
			}
		};
		return emit(plan);
	}

	/** Whether VBA knows a whole number where the binder says Variant: it does not widen then. */
	private isWhole(e: Expression): boolean {
		return !this.L.ctx.module.basic && wholeType(this.L.ctx.bound, e) !== undefined;
	}

	unary(e: UnaryExpression): Lowered {
		if (e.operator === 'Not' && this.L.typeOf(e.operand).kind === 'array')
			return value(rtCall('notArr', this.L.calls.arrayOf(e.operand)), this.L.typeOf(e));
		const a = this.L.scalar(this.L.expr(e.operand), true);
		if (e.operator === '+') return a;
		const vt = rawVt(a);
		if (e.operator === '-') {
			if (vt === 2 || vt === 3)
				return raw(rtCall(CHECK[vt] as string, unary('-', a.expr)), vt, a.type);
			if (vt === 5) return raw(unary('-', a.expr), 5, a.type);
			const strict = !isVariant(a.type) || this.isWhole(e.operand);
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
		typed: Typing,
	): Lowered {
		return this.compare(COMPARE[op] as BinaryOp, a, b) ?? this.genericRelation(op, a, b, typed);
	}

	/** What the declared types say about comparing a number with text. */
	private genericRelation(op: BinaryOperator, a: Lowered, b: Lowered, typed: Typing): Lowered {
		const text = this.L.ctx.module.options.compareText ? 1 : 0;
		const v = rtCall(
			GENERIC[op],
			this.L.coerce.toValue(this.L.scalar(a)),
			this.L.coerce.toValue(this.L.scalar(b)),
			lit(text | (COMPARISON_TYPINGS.indexOf(typed) << 1)),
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

	private generic(e: BinaryExpression, left: Lowered, right: Lowered): Lowered {
		const op = e.operator;
		// Operands are read for their simple values, except the object references `Is` compares.
		const number = STRICT.has(op) || op === '^';
		const a = op === 'Is' ? left : this.L.scalar(left, number);
		const b = op === 'Is' ? right : this.L.scalar(right, number);
		const fn = GENERIC[op];
		const va = this.L.coerce.toValue(a);
		const vb = this.L.coerce.toValue(b);
		const result = this.L.typeOf(e);
		if (!this.L.ctx.module.basic && givesAnyDate(this.L.ctx.bound, e))
			return value(rtCall('toDate', va, vb, lit(op === '+' ? 1 : -1)), result);
		if (STRICT.has(op)) {
			// A comparison with a Variant is a Variant, though it is held as a Boolean.
			const typed = (o: Expression) => !isVariant(this.L.typeOf(o)) || this.isWhole(o);
			const strict = typed(e.left) && typed(e.right);
			return value(rtCall(fn, va, vb, lit(strict)), result);
		}
		if (COMPARE[op]) {
			return this.genericRelation(op, a, b, this.L.typing(e.left, e.right));
		}
		if (op === 'Like') {
			return value(rtCall('like', va, vb, lit(this.L.ctx.module.options.compareText)), result);
		}
		if (op === 'Is') {
			const pair = this.L.held.list([e.left, e.right], [va, vb]);
			return raw(rtCall('toBool', rtCall('is', ...pair)), 11, BOOLEAN);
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
