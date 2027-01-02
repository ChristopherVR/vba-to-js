// Where a ByRef argument lives: the variable, element or field an expression names as a `Ref`, or a
// temporary cell for any other expression.
import type { Expression } from 'vba-interpreter/lang';
import type { StaticType, VariableSymbol } from 'vba-interpreter/semantic';
import { call, id, lit, member, str, type Expr } from '../ts/ast';
import { declaredClasses } from './coerce';
import type { ExpressionTranslator } from './expressions';
import { isHeldOperand } from './held';
import { holdsObject } from './lifetime';
import { givesValue } from '../order/paren';
import { autoInstance } from './locals';
import { widthExpression } from './types';

export class ReferenceTranslator {
	constructor(private readonly x: ExpressionTranslator) {}

	/** A cell for an expression passed ByRef, which holds what the callee stores in it too. */
	temporary(e: Expression, value: Expr, objects: boolean, variant = false): Expr {
		// `(item)` that reads a default member is a copy already.
		const copy = e.kind === 'Paren' && !givesValue(this.x.ctx.bound, e);
		if (!objects || !this.x.proc?.objectSlots)
			return call(this.x.helper(copy ? 'refCopy' : 'ref'), [value]);
		const cell = call(this.x.helper(copy ? 'objectRefCopy' : 'objectRef'), [value]);
		return this.held(cell, true, variant);
	}

	/** An object made for an argument, a ByVal `variant` or another, lives until the statement ends. */
	held(value: Expr, object: boolean, variant = false): Expr {
		return object && this.x.proc?.objectSlots && !isHeldOperand(this.x, value)
			? call(this.x.helper('heldObject'), variant ? [value, lit('true')] : [value])
			: value;
	}

	/**
	 * A `Ref` to the variable, element or field `e` names. `nullable`: the receiver tells the null
	 * string from "", so a place that does not (or the other way round) is read as text.
	 */
	reference(e: Expression, objects = holdsObject(this.x.typeOf(e)), nullable = false): Expr {
		const place = this.place(e, objects);
		if (nullable && this.x.ctx.facts.nullText.holds(e))
			return call(this.x.helper('nullTextRef'), [place]);
		if (this.x.ctx.facts.nullText.reads(e) !== nullable)
			return call(this.x.helper('textRef'), [place]);
		const width = widthExpression(this.x, this.x.typeOf(e));
		return width === undefined ? place : call(this.x.helper('fixedStringRef'), [place, width]);
	}

	/** `typed` for the parameter of a call, which `withArrayRefs` ends: an object is lent to it. */
	lent(e: Expression, reference: Expr): Expr {
		const type = this.x.typeOf(e);
		// One declared As Object is the parameter itself.
		if (type.kind !== 'object' || type.className === null || this.x.ctx.module.basic)
			return this.typed(e, reference);
		return call(this.x.helper('lentRef'), [reference, ...declaredClasses(this.x, type)]);
	}

	/** `reference` for a Variant parameter: what that stores converts to the type of `e`. */
	typed(e: Expression, reference: Expr): Expr {
		const type = this.x.typeOf(e);
		if (type.kind === 'object') {
			const classes = declaredClasses(this.x, type);
			return call(this.x.helper('typedRef'), [reference, str('Object'), ...classes]);
		}
		if (type.kind === 'array') return call(this.x.helper('arrayRef'), [reference]);
		if (type.kind !== 'scalar' || widthExpression(this.x, type) !== undefined) return reference;
		const name = type.enumName !== null ? 'Long' : type.name;
		return call(this.x.helper('typedRef'), [reference, str(name)]);
	}

	/** Whether `e` holds objects of one class, and a parameter of type `param` takes others too. */
	isNarrower(e: Expression, param: StaticType): boolean {
		const type = this.x.typeOf(e);
		return (
			param.kind === 'object' &&
			type.kind === 'object' &&
			param.className?.toLowerCase() !== type.className?.toLowerCase() &&
			declaredClasses(this.x, type).length > 0
		);
	}

	/**
	 * `reference` for a parameter of a type of its own. An element of the array a Variant holds can
	 * be of any type, which the parameter converts.
	 */
	converted(e: Expression, reference: Expr, param: StaticType): Expr {
		const dynamic = e.kind === 'CallOrIndex' && this.x.ctx.bound.invocation(e)?.kind === 'dynamic';
		if (!dynamic || (param.kind !== 'scalar' && param.kind !== 'object')) return reference;
		const type =
			param.kind === 'object'
				? [str('Object'), ...declaredClasses(this.x, param)]
				: [str(param.enumName !== null ? 'Long' : param.name)];
		return call(this.x.helper('convertedRef'), [reference, ...type]);
	}

	/**
	 * `e` as what a statement writes: a variable of another module, which that module alone can
	 * assign, is written through `refTo(() => Total, let_Total).value`.
	 */
	target(e: Expression): Expr {
		const b =
			e.kind === 'Name' || e.kind === 'MemberAccess' ? this.x.ctx.bound.binding(e) : undefined;
		const imported =
			b?.kind === 'variable' &&
			b.symbol.scope === 'module' &&
			!autoInstance(b.symbol) &&
			this.x.ctx.isOther(b.symbol.module);
		if (!imported) return this.x.place(e);
		const out = member(this.place(e, false), 'value');
		this.x.ctx.waits?.value(out, e, this.x.typeOf(e));
		return out;
	}

	private place(e: Expression, objects: boolean): Expr {
		const ctx = this.x.ctx;
		const b = e.kind === 'Name' || e.kind === 'MemberAccess' ? ctx.bound.binding(e) : undefined;
		if (b?.kind === 'variable' && autoInstance(b.symbol)) {
			const place = this.x.variable(b.symbol);
			if (place.kind === 'member') {
				const module = ctx.waits?.newClass(b.symbol);
				if (module) ctx.waits?.cells.set(place.object, module);
				return place.object;
			}
		}
		if (b?.kind === 'variable' && b.symbol.scope === 'module') {
			// A module qualifier names the same storage as the unqualified variable.
			// ES module imports are live but read-only, so their writes need a setter.
			const { module, name } = b.symbol;
			const qualified = e.kind === 'MemberAccess';
			const variable = this.x.variable(b.symbol, qualified);
			if (!ctx.isOther(module)) return this.accessorRef(variable, this.address(b.symbol));
			const address = this.address(b.symbol);
			// Nothing assigns a variable whose module has no setter: a With block only reads it.
			const setter = ctx.facts.sharedWrites.has(b.symbol)
				? [
						ctx.imports.fromModule(
							module,
							ctx.generated(module).setter(ctx.valueName(name)),
							qualified,
						),
					]
				: address.map(() => id('undefined'));
			return call(this.x.helper('refTo'), [
				{ kind: 'arrow', params: [], body: variable },
				...setter,
				...address,
			]);
		}
		if (e.kind === 'Name' && b) {
			if (b.kind === 'dynamic' && b.fallback) {
				if (ctx.facts.basicLocals.has(b.fallback)) {
					const cell = this.x.place(e);
					return call(this.x.helper('basicRef'), [cell.kind === 'member' ? cell.object : cell]);
				}
				// Without Option Explicit an undeclared name is a variable, kept on the host object.
				if (!ctx.module.options.explicit)
					return this.accessorRef(
						this.x.expr(e),
						ctx.facts.addresses.uses ? [str(`host.${b.name.toLowerCase()}`)] : [],
						// Nothing counts what the host object holds.
						objects && ctx.facts.terminators,
					);
			}
			if (b.kind === 'result') {
				const own = this.x.proc?.places.get(b.symbol);
				return own ? id(own) : this.slotRef(this.x.place(e), objects);
			}
			if (b.kind === 'param') {
				const local = id(this.x.localName(b.symbol));
				if (ctx.facts.refParams.has(b.symbol)) return local;
				const own = this.x.proc?.places.get(b.symbol);
				if (own) return id(own);
				if (b.symbol.type.kind !== 'array' && !b.symbol.paramArray)
					return this.slotRef(local, objects);
			}
			if ((b.kind === 'variable' || b.kind === 'implicit') && ctx.facts.cells.has(b.symbol)) {
				return id(this.x.localName(b.symbol));
			}
			if (b.kind === 'variable' || b.kind === 'implicit')
				return this.accessorRef(this.x.variable(b.symbol), this.address(b.symbol));
		}
		if (e.kind === 'MemberAccess' && b?.kind === 'udtField') {
			const record = this.x.calls.objectOf(e);
			if (record) {
				const place = call(this.x.helper('refProp'), [record, str(b.field.name)]);
				return ctx.waits?.place(place, e) ?? place;
			}
		}
		if (e.kind === 'CallOrIndex') {
			const kind = ctx.bound.invocation(e)?.kind;
			if (kind === 'index') {
				const indices = e.args.map((a) => (a.value ? this.x.long(a.value) : id('undefined')));
				const place = call(this.x.helper('refItem'), [this.x.expr(e.target), ...indices]);
				return ctx.waits?.place(place, e) ?? place;
			}
			if (kind === 'dynamic' && this.x.typeOf(e.target).kind === 'variant') {
				return call(this.x.helper('refIndex'), [
					this.x.expr(e.target),
					...this.x.calls.args.written(e.args),
				]);
			}
		}
		return this.temporary(e, this.x.expr(e), objects);
	}

	/** The name VarPtr knows a module or Static variable by, in a project that asks for addresses. */
	private address(sym: VariableSymbol): Expr[] {
		const { facts, isClass } = this.x.ctx;
		const shared = sym.scope === 'module' || (sym.scope === 'static' && !isClass);
		if (!facts.addresses.uses || !shared) return [];
		const name = sym.scope === 'static' ? this.x.staticName(sym) : sym.name;
		return [str(`${sym.module}.${name}`)];
	}

	/** `accessorRef` of a parameter or the result, which holds what the callee stores at once. */
	private slotRef(place: Expr, objects: boolean): Expr {
		const reference = this.accessorRef(place);
		return objects && this.x.proc?.objectSlots && place.kind === 'id'
			? call(this.x.helper('slotRef'), [reference])
			: reference;
	}

	/** A `Ref` over a place: `refProp(this, 'x')` for a field, `refTo(...)` for a variable. */
	accessorRef(place: Expr, address: Expr[] = [], escapes = false): Expr {
		if (place.kind === 'member' && address.length === 0 && !escapes)
			return call(this.x.helper('refProp'), [place.object, str(place.name)]);
		const name = place.kind === 'id' && place.name === 'v' ? 'value' : 'v';
		const v = id(name);
		return call(this.x.helper('refTo'), [
			{ kind: 'arrow', params: [], body: place },
			{
				kind: 'arrow',
				params: [{ name }],
				body: {
					kind: 'assign',
					op: '=',
					target: place,
					value: escapes ? call(this.x.helper('escapeReference'), [v]) : v,
				},
			},
			...address,
		]);
	}
}
