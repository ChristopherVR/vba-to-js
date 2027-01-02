// Translates VBA expressions to TypeScript expressions, by what the binder decided each name and
// call is. Operators live in `operators.ts`, calls and member access in `calls.ts`, assignment
// coercion in `coerce.ts`; this class dispatches and translates names and literals.
import type { ArrayBound, Expression, NameExpression } from 'vba-interpreter/lang';
import {
	SCRIPTING_CONSTANTS,
	scalarType,
	type Binding,
	type ParamSymbol,
	type StaticType,
	type VariableSymbol,
} from 'vba-interpreter/semantic';
import { implicitConversion, tsIdentifier } from '../bridge/names';
import { call, id, lit, member, present, str, type Expr } from '../ts/ast';
import { readsValue } from '../order/paren';
import { CallTranslator } from './calls';
import { coerce } from './coerce';
import type { LocalBinding, ModuleContext, ProcedureContext } from './context';
import { overflows } from './enums';
import { heldOperand } from './held';
import { autoInstance } from './locals';
import { variantExpr } from './numeric-variant';
import { plainText } from './null-text';
import { OperatorTranslator } from './operators';
import { OrderTranslator } from './order';
import { currencyValue, extendedValue } from './precision';
import { refinedType } from './typing';
import { categoryOf, type Category } from './types';

/** Whether a name is written `[in brackets]`. */
const inBrackets = (e: Expression): boolean => e.kind === 'Name' && e.name.bracketed;

/** A translated expression with its VBA type and category. */
export interface TExpr {
	readonly expr: Expr;
	readonly type: StaticType;
	readonly cat: Category;
	readonly source: Expression;
	/** `expr` is a value `source` gave before, with its numeric subtype. */
	readonly read?: boolean;
}

export const texpr = (expr: Expr, type: StaticType, source: Expression): TExpr => ({
	expr,
	type,
	cat: categoryOf(type),
	source,
});

export class ExpressionTranslator {
	readonly ops: OperatorTranslator;
	readonly calls: CallTranslator;
	readonly order: OrderTranslator;
	private widthBudget: number | undefined;

	constructor(
		readonly ctx: ModuleContext,
		readonly proc: ProcedureContext | null,
	) {
		this.ops = new OperatorTranslator(this);
		this.calls = new CallTranslator(this);
		this.order = new OrderTranslator(this);
	}

	/** A helpers export, imported on first use. */
	helper(name: string): Expr {
		return this.ctx.imports.helper(name);
	}

	/** The static type of an expression, refined where the translator knows more than the binder. */
	typeOf(e: Expression): StaticType {
		return refinedType(this.ctx.bound, e);
	}

	/** The expression as a typed value. */
	value(e: Expression): TExpr {
		const expr = this.translate(e);
		const type = this.typeOf(e);
		// VBA's array bounds check either yields a scalar or raises error 9.
		// Express that invariant for TypeScript's noUncheckedIndexedAccess.
		const read: Expr = type.kind === 'scalar' ? present(expr) : expr;
		if (read !== expr) this.ctx.waits?.like(read, expr);
		return texpr(read, type, e);
	}

	/** The expression's TypeScript. */
	expr(e: Expression): Expr {
		return this.translate(e);
	}

	/** The variable an expression names, to store into or to read with the null string. */
	place(e: Expression): Expr {
		const out = this.order.result(e) ?? this.read(e);
		this.ctx.waits?.value(out, e, this.typeOf(e));
		return out;
	}

	/** The expression as a condition (`If`, `While`). */
	cond(e: Expression, ahead = true): Expr {
		return this.order.alone(e, () => this.truth(e), ahead);
	}

	private truth(e: Expression): Expr {
		const v = this.value(e);
		switch (v.cat) {
			case 'boolean':
				return v.expr;
			default:
				return call(this.helper('isTrue'), [v.expr]);
		}
	}

	/** The expression stored into a variable of type `target` (Let coercion). */
	coerced(e: Expression, target: StaticType): Expr {
		const cur = currencyValue(this, e, target);
		if (cur) return cur;
		return target.kind === 'variant'
			? variantExpr(this, e)
			: coerce(this, this.value(e), target, e);
	}

	/** A hoisted Static initializer cannot name a procedure's constants. A public
	 * record field can also carry a private width into another module. Inline only
	 * such inaccessible constants, bounding expansion of shared or cyclic inputs. */
	width(e: Expression): Expr {
		this.widthBudget = 64;
		try {
			return this.coerced(e, scalarType('Long'));
		} finally {
			this.widthBudget = undefined;
		}
	}

	/** An object made for a call: it terminates before the other ones of its statement. */
	private received(e: Expression, value: Expr): Expr {
		if (!this.proc?.receivers.has(e)) return value;
		const out = call(this.helper('vbReceiver'), [value]);
		this.ctx.waits?.value(out, e, this.typeOf(e));
		return out;
	}

	private translate(e: Expression): Expr {
		const plain = this.place(e);
		// What was evaluated before is held there.
		if (this.order.result(e)) return plain;
		if (this.proc?.operands.has(e)) {
			const held = heldOperand(this, plain);
			this.ctx.waits?.value(held, e, this.typeOf(e));
			return this.received(e, held);
		}
		if (this.proc?.receivers.has(e)) return this.received(e, plain);
		if (e.kind === 'Paren' || !this.ctx.facts.nullText.reads(e)) return plain;
		const text = plainText(plain);
		this.ctx.waits?.value(text, e, this.typeOf(e));
		return text;
	}

	private read(e: Expression): Expr {
		switch (e.kind) {
			case 'NumberLiteral': {
				const spelling = numberText(e.value, e.radix);
				const roundTripSpelling = spelling.replace(/^0x/, '&H').replace(/^0o/, '&O');
				const native = lit(spelling);
				const mantissa = e.exact?.mantissa ?? e.bigValue;
				if (mantissa && mantissa.replace(/^-/, '').length > 15)
					return call(this.helper('numericLiteral'), [native, str(e.text), str(mantissa)]);
				// JavaScript numbers do not carry VBA suffixes or signed radix widths.
				return e.text.toUpperCase() === roundTripSpelling.toUpperCase() &&
					(e.radix === 10 || e.value < 0x8000)
					? native
					: call(this.helper('numericLiteral'), [native, str(e.text)]);
			}
			case 'StringLiteral':
				return str(e.value);
			case 'BooleanLiteral':
				return lit(e.value ? 'true' : 'false');
			case 'DateLiteral': {
				const p = e.parts;
				const parts = [p.year, p.month, p.day, ...(p.hasTime ? [p.hour, p.minute, p.second] : [])];
				return call(
					this.helper('dateLit'),
					parts.map((n) => lit(String(n))),
				);
			}
			case 'NothingLiteral':
				return this.helper('Nothing');
			case 'EmptyLiteral':
				return this.helper('Empty');
			case 'NullLiteral':
				return this.helper('Null');
			case 'Paren':
				// `(item)` is what the default member of the object gives, read once.
				if (readsValue(this.ctx.bound, e))
					return call(this.helper('copyArgument'), [
						call(this.helper('asVariant'), [variantExpr(this, e.expression)]),
					]);
				return this.translate(e.expression);
			case 'Unary':
				return this.ops.unary(e);
			case 'Binary':
				return extendedValue(this, e) ?? this.ops.binary(e);
			case 'TypeOf':
				return this.ops.typeOf(e);
			case 'New':
				return this.calls.newObject(e);
			case 'Me':
				return this.me();
			case 'Name':
				return this.name(e);
			case 'MemberAccess':
			case 'DictionaryAccess':
				return this.calls.member(e);
			case 'CallOrIndex': {
				if (this.ctx.facts.lentValues.has(e))
					return member(this.calls.args.refs.reference(e), 'value');
				const value = extendedValue(this, e) ?? this.calls.callOrIndex(e);
				// A record array constructs every element, including after ReDim.
				return this.typeOf(e).kind === 'udt' ? present(value) : value;
			}
			case 'AddressOf': {
				const procedure = this.calls.procedure(e.procedure);
				return procedure
					? call(this.helper('AddressOf'), [procedure])
					: this.notValue(e, 'needs a procedure of a standard module');
			}
			case 'FileNumber':
				return call(this.helper('fileNumber'), [this.translate(e.expression)]);
			case 'InvalidExpression':
				return call(this.helper('notTranslated'), [str(this.sourceText(e))]);
		}
	}

	/** The source text of a node. */
	sourceText(e: { readonly span: Expression['span'] }): string {
		return this.ctx.project
			.source(this.ctx.module.name)
			.slice(e.span.start.offset, e.span.end.offset);
	}

	/** `Me`: `this` in a class, the host object of a document module. */
	me(): Expr {
		if (this.ctx.isClass) return id('this');
		return this.calls.objects.get(this.ctx.imports.hostObject(), this.ctx.module.name);
	}

	/** A name, by its binding. */
	name(e: NameExpression): Expr {
		const b = this.ctx.bound.binding(e);
		return b ? this.bound(b, e) : id(this.ctx.valueName(e.name.name));
	}

	/** The expression a binding stands for, read as a value. */
	bound(b: Binding, e: Expression): Expr {
		switch (b.kind) {
			case 'variable':
			case 'implicit':
				return this.variable(b.symbol, e.kind === 'MemberAccess');
			case 'param':
				return this.param(b.symbol);
			case 'result':
				return id(this.proc?.resultName ?? this.ctx.valueName(b.procedure.name));
			case 'const':
				if (
					this.widthBudget !== undefined &&
					!b.symbol.isPublic &&
					(this.ctx.isOther(b.symbol.module) || (b.symbol.procedure !== null && !this.proc))
				) {
					if (this.widthBudget-- < 1) return this.notValue(e, 'is too deeply nested');
					return b.symbol.type
						? this.coerced(b.symbol.value, b.symbol.type)
						: this.expr(b.symbol.value);
				}
				if (b.symbol.procedure === null && this.ctx.isOther(b.symbol.module)) {
					return this.ctx.imports.fromModule(
						b.symbol.module,
						this.ctx.valueName(b.symbol.name),
						e.kind === 'MemberAccess',
					);
				}
				return id(this.localName(b.symbol));
			case 'enumMember': {
				const owner = this.enumOwner(b.symbol.enumName, b.symbol.module);
				const read = this.calls.objects.get(owner, b.symbol.name, true);
				const value = read.kind === 'member' ? { ...read, constant: true } : read;
				return overflows(b.symbol) ? call(this.helper(implicitConversion('Long')), [value]) : value;
			}
			case 'enum':
				return this.enumOwner(b.symbol.name, b.symbol.module);
			case 'libraryConstant':
				if (SCRIPTING_CONSTANTS.has(b.entry.name.toLowerCase()))
					return member(this.helper('Scripting'), b.entry.name);
				return this.helper(b.entry.name);
			case 'libraryObject':
				// `Err` is an object VBA code can hold; `Debug` is not a value at all.
				if (b.entry.name === 'Debug') return this.notValue(e, 'is not a value');
				return this.helper(b.entry.name === 'VBA' ? 'Err' : b.entry.name);
			case 'module':
				return this.ctx.imports.namespace(b.module.name);
			case 'class': {
				const ctor = this.ctx.isOther(b.module.name)
					? this.ctx.imports.fromModule(b.module.name, b.module.name)
					: id(b.module.name);
				if (b.module.kind === 'form') return call(this.helper('defaultForm'), [ctor]);
				return b.module.predeclared ? call(this.helper('predeclared'), [ctor]) : ctor;
			}
			case 'hostGlobal':
				if (this.ctx.facts.isUserForms(b)) return this.userForms();
				return this.calls.objects.get(this.ctx.imports.hostObject(), b.name, false, inBrackets(e));
			case 'documentObject':
				return this.calls.objects.get(this.ctx.imports.hostObject(), b.module.name);
			case 'me':
				return this.me();
			case 'dynamic':
				if (this.ctx.facts.usesFallback(b.fallback)) return this.variable(b.fallback);
				if (this.ctx.facts.isUserForms(b)) return this.userForms();
				return this.calls.objects.get(
					this.ctx.isForm ? id('this') : this.ctx.imports.hostObject(),
					b.name,
					false,
					inBrackets(e),
				);
			case 'procedure':
			case 'libraryFunction':
			case 'declare':
				return this.calls.callName(e, b);
			case 'unresolved':
				// The binder reported a member that does not exist (`Debug.Foo`).
				return e.kind === 'MemberAccess'
					? call(this.helper('notTranslated'), [str(this.sourceText(e))])
					: id(this.ctx.valueName(b.name));
			case 'member':
			case 'udtField':
			case 'errMember':
				if (e.kind === 'MemberAccess' || e.kind === 'DictionaryAccess') return this.calls.member(e);
				return this.notValue(e);
			default:
				return this.notValue(e);
		}
	}

	/**
	 * A name that has no value (`Debug.Print` read as one, `Debug.Foo`): a diagnostic, and a
	 * `notTranslated(...)` call that raises error 445 when it runs.
	 */
	notValue(e: Expression, why = 'cannot be read as a value'): Expr {
		const text = this.sourceText(e);
		this.ctx.bag.error('unsupported', `${text} ${why}`, e.span);
		return call(this.helper('notTranslated'), [str(text)]);
	}

	/** `UserForms`: `loadedForms({ Dialog })`, with the forms `Add` can make. */
	private userForms(): Expr {
		const forms = this.ctx.bound.modules.filter((m) => m.kind === 'form');
		const entries = forms.map(({ name }) => ({
			name,
			value: this.ctx.isOther(name) ? this.ctx.imports.fromModule(name, name) : id(name),
		}));
		return call(this.helper('loadedForms'), [{ kind: 'object', entries }]);
	}

	private enumOwner(vbaName: string, module: string): Expr {
		const name = tsIdentifier(vbaName);
		return this.ctx.isOther(module) ? this.ctx.imports.fromModule(module, name) : id(name);
	}

	/** Where a variable lives, as an expression. */
	variable(sym: VariableSymbol, qualified = false): Expr {
		switch (sym.scope) {
			case 'instance':
				return this.noted(
					this.calls.objects.get(id('this'), this.ctx.valueName(sym.name), true),
					sym,
				);
			case 'module': {
				const name = this.ctx.valueName(sym.name);
				const place = this.ctx.isOther(sym.module)
					? this.ctx.imports.fromModule(sym.module, name, qualified && !autoInstance(sym))
					: qualified && !autoInstance(sym)
						? this.ctx.qualified(name, 'variable')
						: id(name);
				return autoInstance(sym) ? this.noted(member(place, 'value'), sym) : place;
			}
			case 'static': {
				const name = this.staticName(sym);
				const place = this.ctx.isClass ? member(id('this'), name) : id(name);
				return autoInstance(sym) || this.ctx.facts.basicLocals.has(sym)
					? this.noted(member(place, 'value'), sym)
					: place;
			}
			default: {
				this.proc?.referenced.add(sym);
				const local = id(this.localName(sym));
				if (!this.ctx.facts.cells.has(sym) && !autoInstance(sym)) {
					if (!sym.usage.passedByRef) this.ctx.waits?.locals.add(local);
					return local;
				}
				const read = member(local, 'value');
				if (this.ctx.facts.basicLocals.has(sym)) this.ctx.waits?.hostCells.add(read);
				return this.noted(read, sym);
			}
		}
	}

	private noted(out: Expr, sym: VariableSymbol): Expr {
		this.ctx.waits?.variable(out, sym);
		return out;
	}

	/** The hoisted name of a Static local: `Procedure_name`. */
	staticName(sym: VariableSymbol, owner = this.proc?.procedure): string {
		const procedure = this.ctx.valueName(owner?.name ?? 'static');
		const access = /^Property(Get|Let|Set)$/.exec(owner?.kind ?? '')?.[1]?.toLowerCase() ?? null;
		return this.ctx.generated().staticLocal(sym, procedure, this.ctx.valueName(sym.name), access);
	}

	localName(symbol: LocalBinding): string {
		return this.proc?.localName(symbol) ?? this.ctx.valueName(symbol.name);
	}

	param(sym: ParamSymbol): Expr {
		const local = id(this.localName(sym));
		return this.ctx.facts.refParams.has(sym) ? member(local, 'value') : local;
	}

	/** Array bounds: `upper`, or `[lower, upper]` (Option Base 1 writes its lower bound). */
	bounds(bounds: readonly ArrayBound[]): Expr[] {
		return bounds.map((b) => {
			const bound = (e: Expression) => this.order.alone(e, () => this.long(e));
			const upper = bound(b.upper);
			if (b.lower) return { kind: 'array', items: [bound(b.lower), upper] };
			return this.ctx.module.options.base === 1
				? { kind: 'array', items: [lit('1'), upper] }
				: upper;
		});
	}

	/** A Long expression, for bounds and counts. */
	long(e: Expression): Expr {
		return coerce(this, this.value(e), scalarType('Long'), e);
	}
}

/** A number literal as JavaScript: hex and octal keep their base when positive. */
function numberText(value: number, radix: 8 | 10 | 16): string {
	if (radix === 16 && value >= 0) return `0x${value.toString(16).toUpperCase()}`;
	if (radix === 8 && value >= 0) return `0o${value.toString(8)}`;
	return String(value);
}
