// The expression lowerer: a dispatch table from AST node kind to the lowerer class that owns it.
// Adding an expression kind means adding one entry here and one method in the owning class.
import type { Expression } from 'vba-interpreter/lang';
import { LowerError } from '../errors';
import { readsValue } from '../../../order/paren';
import type { Lowering } from '../lowering';
import type { Lowered } from '../repr';
import { NameLowerer } from './bindings';
import {
	booleanLiteral,
	constantValue,
	dateLiteral,
	numberLiteral,
	stringLiteral,
} from './literals';
import { ObjectLowerer } from './objects';
import { OperatorLowerer } from './operators';

type Handler<K extends Expression['kind']> = (e: Extract<Expression, { kind: K }>) => Lowered;
type HandlerTable = { readonly [K in Expression['kind']]: Handler<K> };

export class ExpressionLowerer {
	readonly names: NameLowerer;
	readonly operators: OperatorLowerer;
	readonly objects: ObjectLowerer;
	private readonly table: HandlerTable;

	constructor(private readonly L: Lowering) {
		this.names = new NameLowerer(L);
		this.operators = new OperatorLowerer(L);
		this.objects = new ObjectLowerer(L);
		this.table = {
			NumberLiteral: numberLiteral,
			StringLiteral: (e) => stringLiteral(e.value),
			DateLiteral: dateLiteral,
			BooleanLiteral: (e) => booleanLiteral(e.value),
			NothingLiteral: () => constantValue('NOTHING'),
			EmptyLiteral: () => constantValue('E'),
			NullLiteral: () => constantValue('NUL'),
			Name: (e) => this.names.name(e),
			MemberAccess: (e) => this.names.member(e),
			DictionaryAccess: (e) => this.objects.dictionary(e),
			CallOrIndex: (e) => this.operators.extended(e) ?? this.L.calls.value(e, e.target, e.args),
			Me: (e) => this.objects.me(e),
			Paren: (e) => {
				const value = this.lower(e.expression);
				if (!readsValue(this.L.ctx.bound, e)) return value;
				const { expr, repr, type } = value;
				return this.L.letOnce({ expr, repr, type });
			},
			Unary: (e) => this.operators.unary(e),
			Binary: (e) => this.operators.binary(e),
			TypeOf: (e) => this.objects.typeOf(e),
			New: (e) => this.objects.create(e),
			AddressOf: (e) => this.L.calls.addressOf(e),
			// `#n` where a file number is expected: the number's simple value.
			FileNumber: (e) => this.L.scalar(this.L.expr(e.expression)),
			InvalidExpression: (e) => {
				throw new LowerError('Invalid expression', e.span);
			},
		};
	}

	lower(e: Expression): Lowered {
		return this.L.order.result(e) ?? (this.table[e.kind] as Handler<typeof e.kind>)(e as never);
	}
}
