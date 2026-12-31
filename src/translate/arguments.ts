// Call arguments: matched to the callee's parameters (named arguments placed, omitted ones
// `undefined`), coerced to a typed ByVal parameter, and passed as a `Ref` to a ByRef parameter
// the callee writes.
import type { Argument, Expression } from 'vba-interpreter/lang';
import type {
	BoundArgument,
	BoundProcedure,
	CallSite,
	ParamSymbol,
	StaticType,
} from 'vba-interpreter/semantic';
import { textOperand, variantExpr, nativeNumber } from './numeric-variant';
import { givesValue } from '../order/paren';
import { checkedClasses, declaredClasses } from './coerce';
import { nullableStore, warnPlain } from './null-text';
import { call, castTo, id, present, str, type Expr } from '../ts/ast';
import type { ExpressionTranslator } from './expressions';
import { heldOperand, isHeldOperand, isHelper } from './held';
import { holdsObject } from './lifetime';
import { ReferenceTranslator } from './references';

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

	readonly refs: ReferenceTranslator;

	constructor(private readonly x: ExpressionTranslator) {
		this.refs = new ReferenceTranslator(x);
	}

	/** Release borrowed elements on return and on failures during argument evaluation. */
	withRefs(args: Expr[], invoke: Expr): Expr {
		return args.some((arg) => this.arrayRefs.has(arg))
			? call(this.x.helper('withArrayRefs'), [{ kind: 'arrow', params: [], body: invoke }])
			: invoke;
	}

	/** `withRefs` for a call that locks the array of an element it is given the value of. */
	withLocks(values: readonly (Expression | null)[], invoke: Expr): Expr {
		return values.some((e) => e && this.x.ctx.facts.lentValues.has(e))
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
	late(args: readonly Argument[], method?: string, member = method !== undefined): Expr[] {
		const keeps = method !== undefined && this.x.ctx.facts.late.keepsObjects(method);
		return args.map((a) => {
			const place = this.x.ctx.facts.late.refs.get(a);
			let value: Expr;
			if (place) {
				value = this.lateReference(place);
			} else {
				value = a.value ? variantExpr(this.x, a.value) : this.x.helper('Missing');
				// Preserve explicit parentheses even for scalar temporaries on reversal.
				if (a.value?.kind === 'Paren' && !givesValue(this.x.ctx.bound, a.value))
					value = call(this.x.helper('copyArgument'), [value]);
				if (a.value && keeps) value = this.kept(value, a.value);
				// The statement holds an array made for the call, whose parameter is a copy.
				const array = a.value && ['variant', 'array'].includes(this.x.typeOf(a.value).kind);
				if (array && !this.x.ctx.module.basic && isHeldOperand(this.x, value))
					value = call(this.x.helper('copyArray'), [value]);
				if (member && a.value && this.mayBeMissing(a.value))
					value = call(this.x.helper('passedOn'), [value]);
			}
			const out = a.name ? call(this.x.helper('namedArg'), [str(a.name.name), value]) : value;
			if (value !== out && this.arrayRefs.has(value)) this.arrayRefs.add(out);
			return out;
		});
	}

	/** Whether an argument is an Optional Variant parameter, which may not have been given. */
	mayBeMissing(e: Expression | null | undefined): boolean {
		const b = e?.kind === 'Name' ? this.x.ctx.bound.binding(e) : undefined;
		return b?.kind === 'param' && b.symbol.optional && b.symbol.type.kind === 'variant';
	}

	/** `lateRef(place)`: the caller's storage, for a procedure that may write to it. */
	private lateReference(place: Expression, lends = false): Expr {
		const storage = this.refs.reference(place);
		const given = lends ? this.refs.lent(place, storage) : this.refs.typed(place, storage);
		const out = call(this.x.helper('lateRef'), [given]);
		if (place.kind === 'CallOrIndex' || isHelper(this.x, given, 'lentRef')) this.arrayRefs.add(out);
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
		this.unlock(site, proc, out);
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
		const rest = site.rest.map((e, i) => {
			if (!e) return this.x.helper('Missing');
			const place =
				linked &&
				((this.isVariable(e, site.restPassing?.[i]) && this.x.ctx.facts.late.argumentPlace(e)) ||
					// An element of the array a Variant holds.
					(e.kind === 'CallOrIndex' && site.restPassing?.[i] === 'ref' ? e : undefined));
			if (place) return this.lateReference(place, true);
			const value = this.erased(e, site.rest.slice(i + 1)) ?? this.element(e, linked);
			// Parentheses keep the variable from what the procedure stores.
			return linked && e.kind === 'Paren' && !givesValue(this.x.ctx.bound, e)
				? call(this.x.helper('copyArgument'), [value])
				: value;
		});
		return trim([...out, ...rest]);
	}

	/** Conversions that read a default member while an element before them is lent. */
	private unlock(site: CallSite, proc: BoundProcedure, out: Expr[]): void {
		const { lentParams } = this.x.ctx.facts;
		const first = proc.params.findIndex((p) => lentParams.has(p));
		if (first < 0) return;
		for (let i = first + 1; i < out.length; i++) {
			const e = site.params[i]?.expression;
			if (!e || proc.params[i]?.type.kind !== 'scalar') continue;
			if (!['object', 'variant'].includes(this.x.typeOf(e).kind)) continue;
			const body = out[i] as Expr;
			out[i] = call(this.x.helper('unlent'), [{ kind: 'arrow', params: [], body }]);
		}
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
				const reference = this.refs.reference(e, holdsObject(param.type), nullText.has(param));
				if (nullText.has(param) && !nullText.reads(e) && !nullText.holds(e))
					warnPlain(this.x, param, e);
				const place =
					param.type.kind === 'variant' || this.refs.isNarrower(e, param.type)
						? this.refs.lent(e, reference)
						: this.refs.converted(e, reference, param.type);
				const lent = isHelper(this.x, place, 'lentRef');
				if (lent || e.kind === 'CallOrIndex') this.arrayRefs.add(place);
				return place;
			}
			// The parameter's own cell holds the value while the rest runs.
			if (holdsObject(param.type)) this.x.proc?.operands.delete(e);
			const expr =
				nullableStore(this.x, param, e) ??
				(param.type.kind === 'variant'
					? variantExpr(this.x, e)
					: param.type.kind === 'scalar'
						? this.x.coerced(e, param.type)
						: this.objectGiven(e, param, this.x.expr(e)));
			const value = this.x.ctx.facts.indexedVariantRefs.has(param)
				? this.copyVariantArray(e, param, expr)
				: expr;
			return this.refs.temporary(
				e,
				this.converts(e, param) ? this.refs.held(value, true) : value,
				holdsObject(param.type),
				param.type.kind === 'variant',
			);
		}
		// The parameter is given a copy of an array, which is then what lives while the rest runs.
		const copied =
			param.type.kind !== 'object' && (param.passing === 'ByVal' || this.makesObject(e));
		const waits = copied && this.x.proc?.operands.delete(e) === true;
		const given = nullableStore(this.x, param, e) ?? this.x.coerced(e, param.type);
		const coerced = param.type.kind === 'object' ? this.objectGiven(e, param, given) : given;
		const own = param.passing === 'ByVal' ? this.copyVariantArray(e, param, coerced) : coerced;
		const made = holdsObject(param.type) && (this.makesObject(e) || this.isReplaced(param));
		const variant = param.type.kind === 'variant';
		const value =
			waits && !(variant && made)
				? heldOperand(this.x, own, variant)
				: this.refs.held(own, made, variant);
		return param.optional && param.type.kind === 'variant'
			? call(this.x.helper('optionalValue'), [value])
			: value;
	}

	/** An argument of RaiseEvent, for a parameter of `type` (null: one that takes no conversion). */
	raised(e: Expression, type: StaticType | null, ref: boolean): Expr {
		if (!ref) return type ? this.x.coerced(e, type) : this.x.expr(e);
		const reference = this.refs.reference(e);
		if (!type) return reference;
		// A value that is no variable is converted in a cell of its own.
		if (isHelper(this.x, reference, 'ref') || isHelper(this.x, reference, 'refCopy'))
			return this.refs.temporary(e, this.x.coerced(e, type), false);
		return type.kind === 'variant' || this.refs.isNarrower(e, type)
			? this.refs.lent(e, reference)
			: this.refs.converted(e, reference, type);
	}

	/** An object parameter takes no other value, which a Variant can turn out to be. */
	private objectGiven(e: Expression, param: ParamSymbol, value: Expr): Expr {
		if (param.type.kind !== 'object') return present(value);
		const classes =
			this.x.typeOf(e).kind === 'object'
				? checkedClasses(this.x, e, param.type)
				: declaredClasses(this.x, param.type);
		// `heldOperand(list[0]!)`: the element, not what holds it, is what may be missing.
		const given =
			isHelper(this.x, value, 'heldOperand') && value.args[0]
				? { ...value, args: [present(value.args[0])] }
				: present(value);
		return this.x.typeOf(e).kind === 'object' && classes.length === 0
			? given
			: call(this.x.helper('asObject'), [value, ...classes]);
	}

	/** A ParamArray that is written to holds what is made for it by itself. */
	private element(e: Expression, linked: boolean): Expr {
		if (!linked || this.x.ctx.module.basic || !this.makesObject(e))
			return this.kept(variantExpr(this.x, e), e);
		this.x.proc?.operands.delete(e);
		const value = variantExpr(this.x, e);
		return this.x.proc?.objectSlots ? heldOperand(this.x, value, true) : value;
	}

	/** `value`, the translated `e`, for a procedure that `CallByName` calls. */
	kept(value: Expr, e: Expression | null | undefined): Expr {
		return this.refs.held(value, !!e && this.makesObject(e));
	}

	/** An object made for a ByRef parameter is its own: the statement holds one it converts to a class. */
	private converts(e: Expression, param: ParamSymbol): boolean {
		if (this.x.ctx.module.basic || param.type.kind !== 'object') return false;
		const from = this.x.typeOf(e);
		const other = from.kind === 'variant' || (from.kind === 'object' && from.className === null);
		return param.type.className !== null && other && this.makesObject(e);
	}

	/** A ByVal parameter that is given another object: what it was called with waits for the call. */
	private isReplaced(param: ParamSymbol): boolean {
		return param.passing === 'ByVal' && param.type.kind === 'object' && param.usage.setWritten;
	}

	/** Whether `e` can give an object that nothing else holds. */
	private makesObject(e: Expression): boolean {
		return e.kind === 'New' || (this.isCall(e) && holdsObject(this.x.typeOf(e)));
	}

	/** An element of an array of Variants that one of the `later` arguments may erase. */
	private erased(e: Expression, later: readonly (Expression | null)[]): Expr | undefined {
		if (e.kind !== 'CallOrIndex' || e.target.kind !== 'Name') return undefined;
		const { bound, facts } = this.x.ctx;
		const b = bound.invocation(e)?.kind === 'index' ? bound.binding(e.target) : undefined;
		if (b?.kind !== 'variable' || b.symbol.bounds?.length || this.x.typeOf(e).kind !== 'variant')
			return undefined;
		if (!later.some((other) => other && facts.effects.changes(other, b.symbol))) return undefined;
		const indices = e.args.map((a) => (a.value ? this.x.long(a.value) : UNDEFINED));
		return call(this.x.helper('keptItem'), [this.x.expr(e.target), ...indices]);
	}

	/** A field of a record is given to a ParamArray by value when the binder says so. */
	private isVariable(e: Expression, passing: string | undefined): boolean {
		const field = e.kind === 'MemberAccess' && this.x.ctx.bound.binding(e)?.kind === 'udtField';
		return !field || passing === 'ref';
	}

	/** `F` and `o.P` call as `F()` and `o.P()` do. */
	private isCall(e: Expression): boolean {
		if (e.kind === 'CallOrIndex') return true;
		if (e.kind !== 'Name' && e.kind !== 'MemberAccess') return false;
		return this.x.ctx.bound.binding(e)?.kind === 'procedure';
	}

	/** A by-value Variant owns its array value; object references and scalars stay as-is. */
	private copyVariantArray(e: Expression, param: ParamSymbol, value: Expr): Expr {
		if (param.type.kind !== 'variant') return value;
		const source = this.x.typeOf(e);
		return source.kind === 'array' || source.kind === 'variant'
			? call(this.x.helper('copyArray'), [value])
			: value;
	}
}
