// Arguments: to a compiled procedure in its native convention (`Signatures`), to a library
// function (Values, `undefined` when omitted) and to a late-bound member (Values, Missing when
// omitted, named arguments as a `NamedArgs` map).
import type { Argument, Expression } from 'vba-interpreter/lang';
import type { BoundArgument, BoundProcedure, CallSite, ParamSymbol } from 'vba-interpreter/semantic';
import { array, lit, prop, rt, rtCall } from '../../ir/build';
import type { JsExpr } from '../../ir/nodes';
import type { Lowering } from '../lowering';

export class ArgumentLowerer {
	constructor(private readonly L: Lowering) {}

	/** Native arguments for `proc` (without the receiver). */
	native(proc: BoundProcedure, site: CallSite): JsExpr[] {
		const out: JsExpr[] = [];
		proc.params.forEach((p, i) => {
			if (p.paramArray) {
				out.push(rtCall('arrOf', array(site.rest.map((e) => this.L.value(e))), lit(0)));
				return;
			}
			out.push(this.nativeArg(p, site.params[i] ?? null));
		});
		return out;
	}

	private nativeArg(p: ParamSymbol, arg: BoundArgument | null): JsExpr {
		if (!arg || !arg.expression) return lit(undefined);
		const sigs = this.L.ctx.program.sigs;
		if (sigs.byRef(p)) {
			if (arg.passing === 'ref') return this.reference(arg.expression);
			return rtCall('tmp', this.copy(arg.expression));
		}
		return this.L.stored(arg.expression, sigs.repr(p));
	}

	/** A Value copy of an expression (what a temporary ByRef argument holds). */
	private copy(e: Expression): JsExpr {
		const l = this.L.expr(e);
		return l.repr.kind === 'value' ? rtCall('copy', l.expr) : this.L.coerce.toValue(l);
	}

	/**
	 * A `Ref` to what `e` names: a variable or parameter, an array element, a UDT field. Anything
	 * else is passed as a temporary (VBA passes a copy of an expression).
	 */
	reference(e: Expression): JsExpr {
		const names = this.L.exprs.names;
		if (e.kind === 'Name' || e.kind === 'MemberAccess') {
			const b = this.L.ctx.bound.binding(e);
			const isNew = (b?.kind === 'variable' || b?.kind === 'implicit') && b.symbol.isNew;
			const place = b && !isNew ? names.place(b) : null;
			if (place) return place.ref();
			if (b?.kind === 'udtField' && e.kind === 'MemberAccess') {
				return rtCall('fieldRef', prop(names.object(e), 'v'), lit(b.field.name));
			}
		}
		if (e.kind === 'CallOrIndex' && this.L.ctx.bound.invocation(e)?.kind === 'index') {
			return rtCall('elemRef', this.L.calls.arrayOf(e.target), this.indices(e.args));
		}
		return rtCall('tmp', this.copy(e));
	}

	/** True for an expression `reference` can point at (a variable, element or field). */
	private isReference(e: Expression): boolean {
		if (e.kind === 'Name' || e.kind === 'MemberAccess') {
			const b = this.L.ctx.bound.binding(e);
			if (!b) return false;
			// An `As New` variable is read (creating its object), not referenced.
			if ((b.kind === 'variable' || b.kind === 'implicit') && b.symbol.isNew) return false;
			return b.kind === 'udtField' || this.L.exprs.names.place(b) !== null;
		}
		return e.kind === 'CallOrIndex' && this.L.ctx.bound.invocation(e)?.kind === 'index';
	}

	/** Array indices as a JS array of raw Longs. */
	indices(args: readonly Argument[]): JsExpr {
		return array(args.map((a) => this.index(a.value)));
	}

	index(e: Expression | null): JsExpr {
		if (!e) return rtCall('raise', lit(9));
		const l = this.L.expr(e);
		if (l.repr.kind === 'raw' && (l.repr.vt === 2 || l.repr.vt === 3)) return l.expr;
		if (l.repr.kind === 'raw' && l.repr.vt === 5) return rtCall('ixD', l.expr);
		return rtCall('ix', this.L.coerce.toValue(l));
	}

	/** Library arguments padded to the entry's parameters (`undefined` when omitted). */
	library(site: CallSite): JsExpr[] {
		return site.params.map((a) => (a?.expression ? this.L.value(a.expression) : lit(undefined)));
	}

	/**
	 * Late-bound arguments: positional Values and, when any argument is named, a NamedArgs map.
	 * With `refs`, variables travel as references (a member call: a compiled class's ByRef
	 * parameter then writes back; host objects receive the values).
	 */
	late(
		args: readonly Argument[],
		refs = false,
	): { readonly values: JsExpr; readonly named: JsExpr | null } {
		const positional = args.filter((a) => !a.name);
		const named = args.filter((a) => a.name);
		// Variables travel as references, so a compiled class's ByRef parameter writes back.
		const values = array(
			positional.map((a) => {
				if (!a.value) return rt('MISSING');
				const ref = refs && !a.byVal && this.isReference(a.value);
				return ref ? this.reference(a.value) : this.L.value(a.value);
			}),
		);
		if (named.length === 0) return { values, named: null };
		const map = rtCall(
			'named',
			array(named.map((a) => lit(a.name?.name ?? ''))),
			array(named.map((a) => (a.value ? this.L.value(a.value) : rt('MISSING')))),
		);
		return { values, named: map };
	}
}
