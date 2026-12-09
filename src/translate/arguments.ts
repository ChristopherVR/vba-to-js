// Call arguments: matched to the callee's parameters (named arguments placed, omitted ones
// `undefined`), coerced to a typed ByVal parameter, and passed as a `Ref` to a ByRef parameter
// the callee writes.
import type { Argument, Expression } from 'vba-interpreter/lang';
import type {
	BoundArgument,
	BoundProcedure,
	CallSite,
	ParamSymbol,
} from 'vba-interpreter/semantic';
import { call, id, str, type Expr } from '../ts/ast';
import type { ExpressionTranslator } from './expressions';

const UNDEFINED = id('undefined');

/** Drops trailing omitted arguments. */
function trim(args: Expr[]): Expr[] {
	while (args.length > 0 && args[args.length - 1] === UNDEFINED) args.pop();
	return args;
}

export class ArgumentTranslator {
	constructor(private readonly x: ExpressionTranslator) {}

	/** The arguments as written (names dropped), for calls the binder cannot match. */
	written(args: readonly Argument[]): Expr[] {
		return trim(args.map((a) => (a.value ? this.x.expr(a.value) : UNDEFINED)));
	}

	/** A library call's arguments in parameter order. */
	libraryPositional(site: CallSite): Expr[] {
		const fixed = site.params.map((a) => (a?.expression ? this.x.expr(a.expression) : UNDEFINED));
		return trim([...fixed, ...site.rest.map((e) => (e ? this.x.expr(e) : UNDEFINED))]);
	}

	/** A procedure call's arguments, matched by the binder. */
	forSite(site: CallSite, proc: BoundProcedure, _written: readonly Argument[]): Expr[] {
		const out = site.params.map((arg, i) => {
			const param = proc.params[i];
			if (!arg || !arg.expression || !param) return UNDEFINED;
			return this.argument(arg, param);
		});
		const rest = site.rest.map((e) => (e ? this.x.expr(e) : this.x.helper('Missing')));
		return trim([...out, ...rest]);
	}

	private argument(arg: BoundArgument, param: ParamSymbol): Expr {
		const e = arg.expression as Expression;
		if (this.x.ctx.facts.refParams.has(param)) {
			if (arg.passing === 'ref') return this.reference(e);
			const expr = this.x.expr(e);
			const value = this.x.ctx.facts.indexedVariantRefs.has(param)
				? this.copyVariantArray(e, param, expr)
				: expr;
			return call(this.x.helper(e.kind === 'Paren' ? 'refCopy' : 'ref'), [value]);
		}
		const coerced = this.x.coerced(e, param.type);
		const value = param.passing === 'ByVal' ? this.copyVariantArray(e, param, coerced) : coerced;
		return param.optional && param.type.kind === 'variant'
			? call(this.x.helper('optionalValue'), [value])
			: value;
	}

	/** A by-value Variant owns its array value; object references and scalars stay as-is. */
	private copyVariantArray(e: Expression, param: ParamSymbol, value: Expr): Expr {
		if (param.type.kind !== 'variant') return value;
		const source = this.x.typeOf(e);
		return source.kind === 'array' || source.kind === 'variant'
			? call(this.x.helper('copyArray'), [value])
			: value;
	}

	/** A `Ref` to the variable, element or field `e` names. */
	reference(e: Expression): Expr {
		const ctx = this.x.ctx;
		const b = e.kind === 'Name' || e.kind === 'MemberAccess' ? ctx.bound.binding(e) : undefined;
		if (e.kind === 'Name' && b) {
			if (
				b.kind === 'param' &&
				(ctx.facts.refParams.has(b.symbol) || ctx.facts.cells.has(b.symbol))
			) {
				return id(this.x.localName(b.symbol));
			}
			if ((b.kind === 'variable' || b.kind === 'implicit') && ctx.facts.cells.has(b.symbol)) {
				return id(this.x.localName(b.symbol));
			}
			if (b.kind === 'variable' || b.kind === 'implicit')
				return this.accessorRef(this.x.variable(b.symbol));
		}
		if (e.kind === 'MemberAccess' && b?.kind === 'udtField' && e.object) {
			return call(this.x.helper('refProp'), [this.x.expr(e.object), str(b.field.name)]);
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
		return call(this.x.helper('ref'), [this.x.expr(e)]);
	}

	/** A `Ref` over a place: `refProp(this, 'x')` for a field, `refTo(...)` for a variable. */
	private accessorRef(place: Expr): Expr {
		if (place.kind === 'member')
			return call(this.x.helper('refProp'), [place.object, str(place.name)]);
		const v = id('v');
		return call(this.x.helper('refTo'), [
			{ kind: 'arrow', params: [], body: place },
			{
				kind: 'arrow',
				params: [{ name: 'v' }],
				body: { kind: 'assign', op: '=', target: place, value: v },
			},
		]);
	}
}
