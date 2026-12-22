// Stores through a property ([MS-VBAL] 5.4.3.8, 5.4.3.9): `Prop(args) = v` and `Set Prop = v`
// call the Property Let or Set procedure natively (through an interface, a late Let or Set of the
// interface-qualified member). The value parameter receives a Let's right side as it is; a typed
// one converts it to its simple value.
import type { Expression } from 'vba-interpreter/lang';
import {
	isVariant,
	VARIANT,
	type BoundProcedure,
	type CallSite,
	type PropertyGroup,
} from 'vba-interpreter/semantic';
import { interfaceMember as qualified } from '../../abi/interface-member';
import { array, assign, call, exprStmt, lit, rt, rtCall } from '../../ir/build';
import type { JsExpr, JsId, JsStmt } from '../../ir/nodes';
import { holdsObjects } from '../analysis';
import { ME } from '../context';
import { LowerError } from '../errors';
import type { Lowering } from '../lowering';
import type { Lowered } from '../repr';

export class PropertyStoreLowerer {
	constructor(private readonly L: Lowering) {}

	/** `Prop(args) = v` / `Set Prop = v`: the Property Let or Set procedure, called natively. */
	store(
		target: Expression,
		group: PropertyGroup,
		site: CallSite,
		value: JsExpr,
		set: boolean,
		/** What `value` was lowered from. */
		source: Expression | null = null,
	): JsStmt[] {
		const { held } = this.L;
		const given = [...site.params.map((a) => a?.expression), ...site.rest];
		const proc = set ? group.set : group.let;
		if (!proc)
			throw new LowerError(`${group.name} has no Property ${set ? 'Set' : 'Let'}`, target.span);
		if (target.kind === 'MemberAccess' && this.L.ctx.program.analysis.interfaces.has(proc.module)) {
			// Through an interface the object's class decides the code: a late Let/Set of the
			// interface-qualified member.
			const values = proc.params.slice(0, -1).map((_, i) => {
				const a = site.params[i];
				return a?.expression ? this.L.value(a.expression) : rt('MISSING');
			});
			const name = lit(qualified(proc.module.name, proc.name));
			const object = held.lend(this.object(target), [...given, source]);
			const indices = array(held.list(given.slice(0, values.length), values));
			const store = rtCall(set ? 'mset' : 'mlet', object, name, indices, value);
			return [exprStmt(this.L.settle(store))];
		}
		const id = this.L.ctx.program.procs.get(proc);
		if (!id) throw new LowerError(`No code for ${proc.qualifiedName}`, target.span);
		// Early bound, Office evaluates the object, then the right side, then the arguments.
		const receiver = this.receiver(target, proc, [...given, source]);
		const r = receiver && receiver !== ME ? this.hoist(receiver) : { pre: [], ref: receiver };
		const t = this.hoist(held.lend(value, given));
		const backs: JsId[] = [];
		const args = this.L.calls.args.native(proc, site, backs).slice(0, proc.params.length - 1);
		args.push(this.valueArg(proc, t.ref));
		const callExpr = call(id, ...(r.ref ? [r.ref] : []), ...args);
		const called = this.L.settleProc(callExpr, this.L.ctx.program.isAsync(proc));
		return [
			...r.pre,
			...t.pre,
			exprStmt(backs.length > 0 ? rtCall('back', called, ...backs) : called),
		];
	}

	/** Evaluates `e` now into a temporary, so what follows is evaluated after it. */
	hoist(e: JsExpr): { pre: JsStmt[]; ref: JsExpr } {
		if (e.k === 'lit') return { pre: [], ref: e };
		const t = this.L.ctx.declare(this.L.ctx.temp('rhs'));
		return { pre: [exprStmt(assign(t, e))], ref: t };
	}

	private valueArg(proc: BoundProcedure, value: JsExpr): JsExpr {
		const last = proc.params[proc.params.length - 1];
		if (!last) throw new LowerError(`${proc.name} has no value parameter`, null);
		const sigs = this.L.ctx.program.sigs;
		// A typed parameter converts an object to its simple value (read here, awaited when a
		// default member answers later); a Variant or object parameter takes it as it is.
		const given: Lowered = { expr: value, repr: { kind: 'value', vt: 12 }, type: VARIANT };
		const typed = !isVariant(last.type) && last.type.kind !== 'object';
		const repr = sigs.repr(last);
		const stored = this.L.coerce.toRepr(
			{ ...(typed ? this.L.scalar(given) : given), type: last.type },
			repr,
		);
		if (!sigs.byRef(last)) return stored;
		return this.L.calls.args.cell(
			this.L.coerce.toValue({ expr: stored, repr, type: last.type }),
			holdsObjects(last.type),
		);
	}

	private receiver(
		target: Expression,
		proc: BoundProcedure,
		later: readonly (Expression | null | undefined)[],
	): JsExpr | null {
		const module = proc.module;
		if (!module.hasMe) return null;
		if (module.kind === 'document' && module !== this.L.ctx.module) {
			return this.L.exprs.names.document(module);
		}
		if (target.kind === 'MemberAccess')
			return rtCall('self', this.L.held.lend(this.object(target), later));
		return ME;
	}

	object(target: Expression): JsExpr {
		if (target.kind === 'MemberAccess') return this.L.exprs.names.object(target);
		return this.L.value(target);
	}
}
