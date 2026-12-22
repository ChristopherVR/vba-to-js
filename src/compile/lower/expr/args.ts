// Arguments: to a compiled procedure in its native convention (`Signatures`), to a library
// function (Values, `undefined` when omitted) and to a late-bound member (Values, Missing when
// omitted, references for assignable arguments to project class members).
import type { Argument, Expression } from 'vba-interpreter/lang';
import type {
	BoundArgument,
	BoundProcedure,
	CallSite,
	ParamSymbol,
} from 'vba-interpreter/semantic';
import { array, lit, prop, rt, rtCall, seq } from '../../ir/build';
import type { JsExpr } from '../../ir/nodes';
import { holdsObjects } from '../analysis';
import type { Lowering } from '../lowering';
import { countsObjects } from '../places';
import type { Lowered, Repr } from '../repr';

/** Late-bound arguments: the positional ones as an array, and a map of the named ones. */
export interface LateArguments {
	readonly values: JsExpr;
	readonly named: JsExpr | null;
}

export class ArgumentLowerer {
	constructor(private readonly L: Lowering) {}

	/** Native arguments for `proc` (without the receiver). */
	native(proc: BoundProcedure, site: CallSite): JsExpr[] {
		const out: JsExpr[] = [];
		proc.params.forEach((p, i) => {
			if (p.paramArray) {
				out.push(rtCall('pArr', this.rest(site)));
				return;
			}
			out.push(this.nativeArg(p, site.params[i] ?? null));
		});
		return out;
	}

	/** A ParamArray's arguments: references to the caller's variables, values otherwise. */
	rest(site: CallSite): Extract<JsExpr, { k: 'array' }> {
		const items = site.rest.map((e, i) =>
			e && site.restPassing?.[i] === 'ref' ? this.reference(e) : this.L.restValue(e),
		);
		return { k: 'array', items };
	}

	private nativeArg(p: ParamSymbol, arg: BoundArgument | null): JsExpr {
		if (!arg || !arg.expression) return lit(undefined);
		const sigs = this.L.ctx.program.sigs;
		if (sigs.byRef(p)) {
			const objects = holdsObjects(p.type);
			if (arg.passing === 'ref')
				return this.checkedRef(p, arg.expression, this.reference(arg.expression, objects));
			const cur = this.L.exprs.operators.currency(arg.expression, p.type);
			if (cur) return rtCall('tmp', cur.expr);
			// A debug build passes by reference what an ordinary one passes by value: the conversion
			// to the parameter's type, and its errors, stay the caller's.
			if (!this.L.ctx.program.debug) return this.temporary(arg.expression, objects);
			const given = { expr: this.converted(p, arg.expression), repr: sigs.repr(p), type: p.type };
			return this.temporary(arg.expression, objects, given);
		}
		return this.held(arg.expression, this.converted(p, arg.expression), sigs.repr(p));
	}

	/**
	 * In a debug build, a reference whose static type does not say that it holds what `p` takes: an
	 * element read from a Variant, an Object given for a class. A copy is converted, and where the
	 * ordinary build passes a value, that value's conversion error is raised here too.
	 */
	private checkedRef(p: ParamSymbol, e: Expression, ref: JsExpr): JsExpr {
		const { program } = this.L.ctx;
		const repr = program.sigs.repr(p);
		if (!program.debug || repr.kind === 'array' || repr.vt === 12 || repr.vt === 8192) return ref;
		const from = this.L.typeOf(e);
		const name = this.L.checkedClass(p.type, from);
		if (from.kind !== 'variant' && name === null) return ref;
		const checked = lit(program.analysis.checkedParams.has(p));
		return this.L.settle(rtCall('dbgArg', ref, lit(repr.vt), lit(name ?? undefined), checked));
	}

	/** An argument as a parameter of `p`'s type takes it (error 13 for another class). */
	private converted(p: ParamSymbol, e: Expression): JsExpr {
		const value = this.L.stored(e, this.L.ctx.program.sigs.repr(p));
		const name = this.L.checkedClass(p.type, this.L.typeOf(e));
		return name === null ? value : rtCall('setv', value, lit(name));
	}

	/**
	 * A `Ref` to what `e` names: a variable or parameter, an array element, a UDT field. Anything
	 * else is passed as a temporary (VBA passes a copy of an expression).
	 */
	reference(e: Expression, objects = holdsObjects(this.L.typeOf(e))): JsExpr {
		const names = this.L.exprs.names;
		if (e.kind === 'Name' || e.kind === 'MemberAccess') {
			const b = this.L.ctx.bound.binding(e);
			const isNew = (b?.kind === 'variable' || b?.kind === 'implicit') && b.symbol.isNew;
			const place = b ? names.place(b) : null;
			// An `As New` variable gets its object before it is referenced.
			if (place && isNew) return seq(this.L.value(e), place.ref());
			if (place) return place.ref();
			if (b?.kind === 'udtField' && e.kind === 'MemberAccess') {
				return rtCall('fieldRef', prop(names.object(e), 'v'), lit(b.field.name));
			}
		}
		if (e.kind === 'CallOrIndex') {
			const inv = this.L.ctx.bound.invocation(e);
			if (inv?.kind === 'index') {
				// The callee borrows the element: its array is locked until the statement ends.
				this.L.ctx.pins++;
				const arr = this.L.calls.arrayOf(e.target);
				// An element of an `As New` array gets its object before it is referenced.
				const create = this.L.calls.newElement(e.target, this.L.typeOf(e));
				return create
					? this.L.settle(rtCall('pinN', arr, this.indices(e.args), create))
					: rtCall('pinE', arr, this.indices(e.args));
			}
			// `v(i)` on a Variant: its element when it holds an array (decided at run time).
			if (inv?.kind === 'dynamic' && this.L.ctx.bound.binding(e.target)?.kind !== 'dynamic') {
				const { values, named } = this.late(e.args);
				const names = named ? [named] : [];
				return this.L.settle(rtCall('idxRef', this.L.value(e.target), values, ...names));
			}
		}
		return this.temporary(e, objects);
	}

	/**
	 * An expression passed ByRef: a temporary cell (it copies arrays and UDTs itself). When objects
	 * are counted and the parameter can hold one, the cell counts what it holds until the statement
	 * ends, so neither the caller's object nor one the callee stores is dropped before.
	 */
	private temporary(e: Expression, objects: boolean, given: Lowered = this.L.expr(e)): JsExpr {
		const value = this.L.coerce.toValue(given);
		if (!this.L.ctx.lifetime || !objects) return rtCall('tmp', value);
		this.L.ctx.pins++;
		return rtCall('pinT', value);
	}

	/**
	 * An object made for a ByVal argument is held until the statement ends when objects are
	 * counted: the callee clearing its parameter does not terminate it.
	 */
	private held(e: Expression, value: JsExpr, repr: Repr): JsExpr {
		if (!this.L.ctx.lifetime || !countsObjects(repr)) return value;
		if (e.kind !== 'New' && !(this.isCall(e) && holdsObjects(this.L.typeOf(e)))) return value;
		this.L.ctx.pins++;
		return rtCall('pinV', value);
	}

	/** `F` and `o.P` call as `F()` and `o.P()` do. */
	private isCall(e: Expression): boolean {
		if (e.kind === 'CallOrIndex') return true;
		if (e.kind !== 'Name' && e.kind !== 'MemberAccess') return false;
		return this.L.ctx.bound.binding(e)?.kind === 'procedure';
	}

	/** True for an expression `reference` can point at (a variable, element or field). */
	private isReference(e: Expression): boolean {
		if (e.kind === 'Name' || e.kind === 'MemberAccess') {
			const b = this.L.ctx.bound.binding(e);
			if (!b) return false;
			return b.kind === 'udtField' || this.L.exprs.names.place(b) !== null;
		}
		return e.kind === 'CallOrIndex' && this.L.ctx.bound.invocation(e)?.kind === 'index';
	}

	/** A dynamic member has no bound parameter list to normalize items().
	 * Empty subscripts still identify the array variable. A parenthesized
	 * expression such as (items) remains a value. */
	private lateArgument(a: Argument, refs: boolean): JsExpr {
		const e = a.value;
		if (!e) return rt('MISSING');
		if (!refs || a.byVal) return this.L.value(e);
		const target =
			e.kind === 'CallOrIndex' && !e.args.length && this.L.typeOf(e.target).kind === 'array'
				? e.target
				: e;
		if (!this.isReference(target)) return this.L.value(e);
		const ref = this.reference(target);
		return a.name ? rtCall('namedRef', ref) : ref;
	}

	/** The implementation may name its parameters differently. Through the interface,
	 * evaluate arguments in declaration order and dispatch them positionally. */
	forInterface(proc: BoundProcedure, args: readonly Argument[]): JsExpr | undefined {
		const slots: Argument[] = [];
		for (const arg of args) {
			const name = arg.name?.name.toLowerCase();
			const i = name ? proc.params.findIndex((p) => p.name.toLowerCase() === name) : slots.length;
			if (i < 0 || slots[i]) return;
			slots[i] = arg;
		}
		return array(Array.from(slots, (a) => (a ? this.lateArgument(a, true) : rt('MISSING'))));
	}

	/** Array indices as a JS array of raw Longs. */
	indices(args: readonly Argument[]): JsExpr {
		return array(args.map((a) => this.index(a.value)));
	}

	index(e: Expression | null): JsExpr {
		if (!e) return rtCall('raise', lit(9));
		const l = this.L.scalar(this.L.expr(e));
		if (l.repr.kind === 'raw' && (l.repr.vt === 2 || l.repr.vt === 3)) return l.expr;
		if (l.repr.kind === 'raw' && l.repr.vt === 5) return rtCall('ixD', l.expr);
		return rtCall('ix', this.L.coerce.toValue(l));
	}

	/** Library arguments padded to the entry's parameters (`undefined` when omitted). */
	library(site: CallSite): JsExpr[] {
		return site.params.map((a) => (a?.expression ? this.L.value(a.expression) : lit(undefined)));
	}

	/**
	 * Late-bound arguments: positional arguments and a map for named ones.
	 * With `refs`, variables travel as references (a member call: a compiled class's ByRef
	 * parameter then writes back; host objects receive the values).
	 */
	late(args: readonly Argument[], refs = false): LateArguments {
		const positional = args.filter((a) => !a.name);
		const named = args.filter((a) => a.name);
		// Variables travel as references, so a compiled class's ByRef parameter writes back.
		const values = array(positional.map((a) => this.lateArgument(a, refs)));
		if (named.length === 0) return { values, named: null };
		const map = rtCall(
			'named',
			array(named.map((a) => lit(a.name?.name ?? ''))),
			array(named.map((a) => this.lateArgument(a, refs))),
		);
		return { values, named: map };
	}
}
