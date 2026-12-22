// Call arguments: matched to the callee's parameters (named arguments placed, omitted ones
// `undefined`), coerced to a typed ByVal parameter, and passed as a `Ref` to a ByRef parameter
// the callee writes.
import type { Argument, Expression } from 'vba-interpreter/lang';
import type {
	BoundArgument,
	BoundProcedure,
	CallSite,
	ParamSymbol,
	VariableSymbol,
} from 'vba-interpreter/semantic';
import { textOperand, variantExpr, nativeNumber } from './numeric-variant';
import { nullableStore, warnPlain } from './null-text';
import { currencyValue } from './precision';
import { NUMERIC_TYPES } from '../bridge/types';
import { call, castTo, id, present, str, type Expr } from '../ts/ast';
import type { ExpressionTranslator } from './expressions';
import { holdsObject } from './lifetime';
import { autoInstance } from './locals';
import { widthExpression } from './types';

const UNDEFINED = id('undefined');

/** Drops trailing omitted arguments. */
function trim(args: Expr[]): Expr[] {
	while (args.length > 0 && args[args.length - 1] === UNDEFINED) args.pop();
	return args;
}

/** Native values, Variants with their numeric subtype, or native ones a function may show as text. */
export type ArgumentForm = 'native' | 'variant' | 'text';

/** Expressions whose Variant value can be Empty; an operator or a constant never gives it. */
const MAY_BE_EMPTY = new Set(['Name', 'MemberAccess', 'DictionaryAccess', 'CallOrIndex', 'Paren']);

export class ArgumentTranslator {
	private readonly arrayRefs = new WeakSet<Expr>();

	constructor(private readonly x: ExpressionTranslator) {}

	/** Release borrowed elements on return and on failures during argument evaluation. */
	withRefs(args: Expr[], invoke: Expr): Expr {
		return args.some((arg) => this.arrayRefs.has(arg))
			? call(this.x.helper('withArrayRefs'), [{ kind: 'arrow', params: [], body: invoke }])
			: invoke;
	}

	/** The arguments as written (names dropped), for calls the binder cannot match. */
	written(
		args: readonly Argument[],
		form: ArgumentForm = 'native',
		optional: (i: number) => boolean = () => false,
	): Expr[] {
		return trim(
			args.map((a, i) => (a.value ? this.inForm(a.value, form, optional(i)) : UNDEFINED)),
		);
	}

	private inForm(e: Expression, form: ArgumentForm, optional = false): Expr {
		// Empty is `undefined`, which an optional argument would take for one left out.
		if (optional && this.x.typeOf(e).kind === 'variant' && MAY_BE_EMPTY.has(e.kind))
			return call(this.x.helper('optionalValue'), [this.inForm(e, form)]);
		if (form === 'variant') return variantExpr(this.x, e);
		return form === 'text' ? textOperand(this.x, e) : this.x.expr(e);
	}

	/** A known host method receives native values for Variant arguments. */
	host(args: readonly Argument[]): Expr[] {
		return trim(
			args.map(({ value }) => {
				if (!value) return UNDEFINED;
				const expr = this.x.expr(value);
				const type = this.x.typeOf(value);
				const native = nativeNumber(this.x, expr, type);
				return this.x.ctx.facts.terminators && holdsObject(type)
					? call(this.x.helper('escapeReference'), [native])
					: native;
			}),
		);
	}

	/**
	 * The late-bound receiver places named arguments after their expressions have run. An object
	 * made for a ByVal parameter of a class of the project lives as long as the call.
	 */
	late(args: readonly Argument[], method?: string): Expr[] {
		const keeps = method !== undefined && this.x.ctx.facts.late.keepsObjects(method);
		return args.map((a) => {
			const place = this.x.ctx.facts.late.refs.get(a);
			let value: Expr;
			if (place) {
				value = this.lateReference(place);
			} else {
				value = a.value ? variantExpr(this.x, a.value) : this.x.helper('Missing');
				// Preserve explicit parentheses even for scalar temporaries on reversal.
				if (a.value?.kind === 'Paren') value = call(this.x.helper('copyArgument'), [value]);
				if (a.value && keeps) value = this.held(value, this.makesObject(a.value));
			}
			const out = a.name ? call(this.x.helper('namedArg'), [str(a.name.name), value]) : value;
			if (value !== out && this.arrayRefs.has(value)) this.arrayRefs.add(out);
			return out;
		});
	}

	/** `lateRef(place)`: the caller's storage, for a procedure that may write to it. */
	private lateReference(place: Expression): Expr {
		const type = this.x.typeOf(place);
		const numeric = type.kind === 'scalar' && type.name !== 'Long' && NUMERIC_TYPES.has(type.name);
		const out = call(this.x.helper('lateRef'), [
			this.reference(place),
			...(numeric ? [str(type.name)] : []),
		]);
		if (place.kind === 'CallOrIndex') this.arrayRefs.add(out);
		return out;
	}

	/** A library call's arguments in parameter order. */
	forLibrary(
		site: CallSite,
		names: readonly string[],
		written: readonly Argument[],
		form: ArgumentForm,
		optional: (i: number) => boolean,
	): Expr[] {
		const translate = (e: Expression) => this.inForm(e, form);
		const fixed = site.params.map((a, i) =>
			a?.expression ? this.inForm(a.expression, form, optional(i)) : UNDEFINED,
		);
		const named = this.namedSite(site, fixed, names, written);
		if (named) return named;
		return trim([...fixed, ...site.rest.map((e) => (e ? translate(e) : UNDEFINED))]);
	}

	/** A procedure call's arguments, matched by the binder. */
	forSite(site: CallSite, proc: BoundProcedure, written: readonly Argument[]): Expr[] {
		const out = site.params.map((arg, i) => {
			const param = proc.params[i];
			if (!arg || !arg.expression || !param) return UNDEFINED;
			return this.argument(arg, param);
		});
		if (written.some((a) => a.name)) {
			const named = this.namedSite(
				site,
				out,
				proc.params.map((p) => p.name),
				written,
			);
			if (named) return named;
		}
		const last = proc.params.at(-1);
		const linked = last !== undefined && this.x.ctx.facts.writtenRests.has(last);
		const rest = site.rest.map((e) => {
			if (!e) return this.x.helper('Missing');
			const place = linked && this.x.ctx.facts.late.argumentPlace(e);
			return place ? this.lateReference(place) : variantExpr(this.x, e);
		});
		return trim([...out, ...rest]);
	}

	/** Match each argument to its already translated, binder-selected slot. Keep
	 * special positional layouts (e.g. InStr's leading optional) in positional form. */
	private namedSite(
		site: CallSite,
		slots: Expr[],
		names: readonly string[],
		written: readonly Argument[],
	): Expr[] | undefined {
		if (site.rest.length || names.length !== slots.length) return;
		const index = new Map(site.params.map((arg, i) => [arg?.expression, i]));
		const out: Expr[] = [];
		for (const arg of written) {
			if (!arg.value) {
				if (arg.name) return;
				out.push(UNDEFINED);
				continue;
			}
			// Whole-array ByRef arguments may be written as items(). The binder
			// records the storage expression itself as the actual argument.
			const i =
				index.get(arg.value) ??
				(arg.value.kind === 'CallOrIndex' && arg.value.args.length === 0
					? index.get(arg.value.target)
					: undefined);
			if (
				i === undefined ||
				(arg.name ? names[i]?.toLowerCase() !== arg.name.name.toLowerCase() : i !== out.length)
			)
				return;
			const body = slots[i];
			if (!body) return;
			const value: Expr = { kind: 'arrow', params: [], body };
			out.push(arg.name ? call(this.x.helper('namedArg'), [str(arg.name.name), value]) : value);
		}
		return this.spread(names, out, slots);
	}

	/** A typed interface declares the argument names and evaluation order, even though
	 * the implementing method is selected at runtime. */
	forInterface(
		proc: BoundProcedure,
		args: readonly Argument[],
		/** Whether the binder passes the variable `value` itself, where the caller knows. */
		byRef: (value: Expression) => boolean = () => false,
	): Expr[] {
		// A Property Let/Set's final parameter comes from the assignment's right side.
		const params =
			proc.kind === 'PropertyLet' || proc.kind === 'PropertySet'
				? proc.params.slice(0, -1)
				: proc.params;
		const slots = args.map((arg, i) => {
			const { name, value } = arg;
			if (!value) return UNDEFINED;
			const place = this.x.ctx.facts.late.refs.get(arg);
			const param = name
				? params.find((p) => p.name.toLowerCase() === name.name.toLowerCase())
				: params[i];
			const rest = params.at(-1);
			if (place && rest?.paramArray && (!param || param === rest)) return this.lateReference(place);
			return !param || param.paramArray
				? variantExpr(this.x, value)
				: this.argument(
						{
							expression: place ?? value,
							passing: place || byRef(value) ? 'ref' : 'temp',
						},
						param,
					);
		});
		if (!args.some((a) => a.name)) return trim(slots);
		const out = slots.map((body, i) => {
			if (body === UNDEFINED) return body;
			const value: Expr = { kind: 'arrow', params: [], body };
			const name = args[i]?.name;
			return name ? call(this.x.helper('namedArg'), [str(name.name), value]) : value;
		});
		return this.spread(
			params.map((p) => p.name),
			out,
			slots,
		);
	}

	private spread(names: readonly string[], out: Expr[], refs: Expr[]): Expr[] {
		const spread: Expr = {
			kind: 'spread',
			operand: call(this.x.helper('boundArgs'), [
				{ kind: 'array', items: names.map((name) => str(name)) },
				...out,
			]),
		};
		if (refs.some((a) => this.arrayRefs.has(a))) this.arrayRefs.add(spread);
		return [spread];
	}

	/** The parameter may be given arrays of several dimensions, which no TypeScript type says. */
	private argument(arg: BoundArgument, param: ParamSymbol): Expr {
		const value = this.given(arg, param);
		const differs = this.x.ctx.facts.ranks.differ(param, arg.expression as Expression);
		return differs ? castTo(value, 'any') : value;
	}

	private given(arg: BoundArgument, param: ParamSymbol): Expr {
		const e = arg.expression as Expression;
		if (this.x.ctx.facts.refParams.has(param)) {
			if (arg.passing === 'ref') {
				const { nullText } = this.x.ctx.facts;
				const reference = this.reference(e, holdsObject(param.type), nullText.has(param));
				if (nullText.has(param) && !nullText.reads(e) && !nullText.holds(e))
					warnPlain(this.x, param, e);
				if (e.kind === 'CallOrIndex') this.arrayRefs.add(reference);
				return reference;
			}
			const expr =
				nullableStore(this.x, param, e) ??
				(param.type.kind === 'variant'
					? variantExpr(this.x, e)
					: (currencyValue(this.x, e, param.type) ?? this.x.expr(e)));
			const value = this.x.ctx.facts.indexedVariantRefs.has(param)
				? this.copyVariantArray(e, param, expr)
				: expr;
			return this.temporary(e, value, holdsObject(param.type));
		}
		const given = nullableStore(this.x, param, e) ?? this.x.coerced(e, param.type);
		const coerced = param.type.kind === 'object' ? present(given) : given;
		const value = this.held(
			param.passing === 'ByVal' ? this.copyVariantArray(e, param, coerced) : coerced,
			this.makesObject(e) && holdsObject(param.type),
		);
		return param.optional && param.type.kind === 'variant'
			? call(this.x.helper('optionalValue'), [value])
			: value;
	}

	/** `value`, the translated `e`, for a procedure that `CallByName` calls. */
	kept(value: Expr, e: Expression | null | undefined): Expr {
		return this.held(value, !!e && this.makesObject(e));
	}

	/** Whether `e` can give an object that nothing else holds. */
	private makesObject(e: Expression): boolean {
		return e.kind === 'New' || (this.isCall(e) && holdsObject(this.x.typeOf(e)));
	}

	/** `F` and `o.P` call as `F()` and `o.P()` do. */
	private isCall(e: Expression): boolean {
		if (e.kind === 'CallOrIndex') return true;
		if (e.kind !== 'Name' && e.kind !== 'MemberAccess') return false;
		return this.x.ctx.bound.binding(e)?.kind === 'procedure';
	}

	/** A cell for an expression passed ByRef, which holds what the callee stores in it too. */
	private temporary(e: Expression, value: Expr, objects: boolean): Expr {
		const copy = e.kind === 'Paren';
		if (!objects || !this.x.proc?.objectSlots)
			return call(this.x.helper(copy ? 'refCopy' : 'ref'), [value]);
		return this.held(call(this.x.helper(copy ? 'objectRefCopy' : 'objectRef'), [value]), true);
	}

	/** An object made for an argument lives until the calling statement ends. */
	private held(value: Expr, object: boolean): Expr {
		return object && this.x.proc?.objectSlots ? call(this.x.helper('heldObject'), [value]) : value;
	}

	/** A by-value Variant owns its array value; object references and scalars stay as-is. */
	private copyVariantArray(e: Expression, param: ParamSymbol, value: Expr): Expr {
		if (param.type.kind !== 'variant') return value;
		const source = this.x.typeOf(e);
		return source.kind === 'array' || source.kind === 'variant'
			? call(this.x.helper('copyArray'), [value])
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
			const setter = ctx.imports.fromModule(
				module,
				ctx.generated(module).setter(ctx.valueName(name)),
				qualified,
			);
			return call(this.x.helper('refTo'), [
				{ kind: 'arrow', params: [], body: variable },
				setter,
				...this.address(b.symbol),
			]);
		}
		if (e.kind === 'Name' && b) {
			if (b.kind === 'dynamic' && b.fallback) {
				if (ctx.facts.basicLocals.has(b.fallback))
					return call(this.x.helper('basicRef'), [id(this.x.localName(b.fallback))]);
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
				return own ? id(own) : this.accessorRef(this.x.place(e));
			}
			if (b.kind === 'param') {
				const local = id(this.x.localName(b.symbol));
				if (ctx.facts.refParams.has(b.symbol)) return local;
				const own = this.x.proc?.places.get(b.symbol);
				if (own) return id(own);
				if (b.symbol.type.kind !== 'array' && !b.symbol.paramArray) return this.accessorRef(local);
			}
			if ((b.kind === 'variable' || b.kind === 'implicit') && ctx.facts.cells.has(b.symbol)) {
				return id(this.x.localName(b.symbol));
			}
			if (b.kind === 'variable' || b.kind === 'implicit')
				return this.accessorRef(this.x.variable(b.symbol), this.address(b.symbol));
		}
		if (e.kind === 'MemberAccess' && b?.kind === 'udtField') {
			// A record does not count the objects its fields hold.
			if (objects && ctx.facts.terminators) return this.accessorRef(this.x.place(e), [], true);
			const record = this.x.calls.objectOf(e);
			if (record) return call(this.x.helper('refProp'), [record, str(b.field.name)]);
		}
		if (e.kind === 'CallOrIndex') {
			const kind = ctx.bound.invocation(e)?.kind;
			if (kind === 'index') {
				const indices = e.args.map((a) => (a.value ? this.x.long(a.value) : UNDEFINED));
				return call(this.x.helper('refItem'), [this.x.expr(e.target), ...indices]);
			}
			if (kind === 'dynamic' && this.x.typeOf(e.target).kind === 'variant') {
				return call(this.x.helper('refIndex'), [this.x.expr(e.target), ...this.written(e.args)]);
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
