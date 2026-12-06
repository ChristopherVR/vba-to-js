// Calls and indexes, lowered from the semantic invocation of each node: a compiled procedure
// called natively (with its receiver), a library function, an array element, a late-bound member
// of an object, a default member, or a name only the host knows.
import type { Argument, Expression, Statement } from 'vba-interpreter/lang';
import type {
	Binding,
	BoundProcedure,
	CallSite,
	Invocation,
	LibraryFunction,
	PropertyGroup,
} from 'vba-interpreter/semantic';
import { VARIANT } from 'vba-interpreter/semantic';
import { libraryKey } from '../../abi/library-key';
import { array, call, lit, method, prop, rt, rtCall } from '../../ir/build';
import type { JsExpr } from '../../ir/nodes';
import { ME } from '../context';
import { LowerError } from '../errors';
import { ERL } from '../internal';
import type { Lowering } from '../lowering';
import { storageVtOf, type Lowered } from '../repr';
import { ArgumentLowerer } from './args';

type Use = 'value' | 'statement';

const variant = (expr: JsExpr): Lowered => ({ expr, repr: { kind: 'value', vt: 12 }, type: VARIANT });

export class CallLowerer {
	readonly args: ArgumentLowerer;

	constructor(private readonly L: Lowering) {
		this.args = new ArgumentLowerer(L);
	}

	value(node: Expression, target: Expression, args: readonly Argument[]): Lowered {
		return this.invoke(node, target, args, 'value');
	}

	statement(node: Expression | Statement, target: Expression, args: readonly Argument[]): JsExpr {
		return this.invoke(node, target, args, 'statement').expr;
	}

	/** The `VbaArray` an array expression holds (an array variable, or a Value holding one). */
	arrayOf(target: Expression): JsExpr {
		const l = this.L.expr(target);
		return l.repr.kind === 'array' ? l.expr : rtCall('arrayOf', this.L.coerce.toValue(l));
	}

	invocation(node: Expression | Statement): Invocation {
		const inv = this.L.ctx.bound.invocation(node);
		if (!inv) throw new LowerError('Unbound call', node.span);
		return inv;
	}

	private invoke(
		node: Expression | Statement,
		target: Expression,
		args: readonly Argument[],
		use: Use,
	): Lowered {
		const inv = this.invocation(node);
		switch (inv.kind) {
			case 'call':
				return this.procedure(target, inv.group, inv.site, use);
			case 'library':
				return this.library(inv.entry, inv.site, target);
			case 'declare':
				return variant(rtCall('raise', lit(445)));
			case 'index':
				return this.element(target, args, inv.elementType);
			case 'member':
				return this.member(target, inv.name, args, use);
			case 'dynamic':
				return this.dynamic(target, args, use);
		}
	}

	/** A compiled procedure, called natively; through an interface it stays late-bound. */
	private procedure(target: Expression, group: PropertyGroup, site: CallSite, use: Use): Lowered {
		const proc = use === 'statement' ? (group.method ?? group.get) : group.reader;
		if (!proc) throw new LowerError(`${group.name} cannot be called here`, target.span);
		const binding = this.L.ctx.bound.binding(target) ?? null;
		const receiver = this.receiver(target, binding, proc);
		if (receiver === 'late') return this.lateProcedure(target, proc, site, use);
		const id = this.L.ctx.program.procs.get(proc);
		if (!id) throw new LowerError(`No code for ${proc.qualifiedName}`, target.span);
		const native = this.args.native(proc, site);
		const callExpr = call(id, ...(receiver ? [receiver] : []), ...native);
		const settled = this.L.settleProc(callExpr, this.L.ctx.program.isAsync(proc));
		const ret = this.L.ctx.program.sigs.returns(proc);
		if (!ret) return variant(settled);
		return { expr: settled, repr: ret, type: proc.returnType ?? VARIANT };
	}

	/** The instance argument a procedure needs: none, `$me`, an object's instance, or late. */
	private receiver(target: Expression, b: Binding | null, proc: BoundProcedure): JsExpr | null | 'late' {
		const module = proc.module;
		if (!module.hasMe) return null;
		if (module.kind === 'document') {
			return module === this.L.ctx.module ? ME : this.L.exprs.names.document(module);
		}
		if (b?.kind === 'procedure' && b.receiver === 'object' && target.kind === 'MemberAccess') {
			if (this.L.ctx.program.analysis.interfaces.has(module)) return 'late';
			return rtCall('self', this.L.exprs.names.object(target));
		}
		return ME;
	}

	/** A member of an interface class: whichever class the object is decides the code. */
	private lateProcedure(target: Expression, proc: BoundProcedure, site: CallSite, use: Use): Lowered {
		if (target.kind !== 'MemberAccess') throw new LowerError('Late call without object', target.span);
		const object = this.L.exprs.names.object(target);
		const values = proc.params.flatMap((p, i) => {
			if (p.paramArray) return site.rest.map((e) => this.L.restValue(e));
			const a = site.params[i];
			return [a?.expression ? this.L.value(a.expression) : rt('MISSING')];
		});
		const fn = use === 'statement' ? 'mcall' : 'mget';
		return variant(this.L.settle(rtCall(fn, object, lit(proc.name), array(values))));
	}

	private library(entry: LibraryFunction, site: CallSite, target: Expression): Lowered {
		const result = (expr: JsExpr): Lowered => ({
			expr: entry.async ? this.L.settle(expr) : expr,
			repr: { kind: 'value', vt: 12 },
			type: entry.returns,
		});
		if (entry.convention === 'special') return result(this.special(entry, site, target));
		const args = this.args.library(site);
		if (entry.paramArray) {
			const fixed = args.slice(0, entry.params.length - 1);
			args.length = 0;
			args.push(...fixed, array(site.rest.map((e) => this.L.restValue(e))));
		}
		const fn = prop(rt('B'), libraryKey(entry.runtime ?? ''));
		if (entry.convention === 'compare') {
			args.unshift(lit(this.L.ctx.module.options.compareText));
		}
		return result(call(fn, ...args));
	}

	private special(entry: LibraryFunction, site: CallSite, target: Expression): JsExpr {
		const arg = (i: number): Expression | null => site.params[i]?.expression ?? null;
		switch (entry.name.toLowerCase()) {
			case 'array':
				return rtCall(
					'arrOf',
					array(site.rest.map((e) => this.L.restValue(e))),
					lit(this.L.ctx.module.options.base),
				);
			case 'lbound':
			case 'ubound': {
				const a = arg(0);
				if (!a) return rtCall('raise', lit(449));
				const l = this.L.expr(a);
				const holder = l.repr.kind === 'array' ? l.expr : this.L.coerce.toValue(l);
				const dim = arg(1);
				const fn = entry.name.toLowerCase() === 'lbound' ? 'lb' : 'ub';
				return dim ? rtCall(fn, holder, this.L.value(dim)) : rtCall(fn, holder);
			}
			case 'erl':
				return rtCall('vLng', this.L.ctx.flat ? ERL : lit(0));
			case 'error':
			case 'error$': {
				const n = arg(0);
				const fn = prop(rt('B'), libraryKey('error'));
				return n ? call(fn, this.L.value(n)) : call(fn);
			}
			default:
				throw new LowerError(`Library function ${entry.name} is not supported`, target.span);
		}
	}

	/** `a(i, j)` on an array: the element Value (coerced to the element type when stored). */
	private element(target: Expression, args: readonly Argument[], elementType: Lowered['type']): Lowered {
		const arr = this.arrayOf(target);
		const vt = elementType.kind === 'array' ? 12 : storageVtOf(elementType);
		return {
			expr: method(arr, 'get', this.args.indices(args)),
			repr: { kind: 'value', vt },
			type: elementType,
		};
	}

	/** `obj.Member(args)` on an object only known at run time. */
	private member(target: Expression, name: string, args: readonly Argument[], use: Use): Lowered {
		const b = this.L.ctx.bound.binding(target);
		const object =
			b?.kind === 'errMember'
				? rt('errObj')
				: target.kind === 'MemberAccess'
					? this.L.exprs.names.object(target)
					: null;
		if (!object) return this.dynamic(target, args, use);
		const { values, named } = this.args.late(args, true);
		const fn = use === 'statement' ? 'mcall' : 'mget';
		const callExpr = named ? rtCall(fn, object, lit(name), values, named) : rtCall(fn, object, lit(name), values);
		return variant(b?.kind === 'errMember' ? callExpr : this.L.settle(callExpr));
	}

	/** A Variant indexed or called, or a name the host resolves at run time. */
	private dynamic(target: Expression, args: readonly Argument[], use: Use): Lowered {
		const b = this.L.ctx.bound.binding(target);
		if (b?.kind === 'dynamic') {
			const { values } = this.args.late(args);
			const items = values.k === 'array' ? values.items : [];
			return variant(this.L.settle(this.L.exprs.names.dynamic(b, items, use === 'statement')));
		}
		const v = this.L.value(target);
		const { values } = this.args.late(args);
		if (args.length === 0) {
			return variant(use === 'statement' ? this.L.settle(rtCall('mcall', v, lit(''), values)) : this.L.settle(rtCall('dv', v)));
		}
		return variant(this.L.settle(rtCall('idx', v, values, rt('ix'))));
	}
}
