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
import { array, assign, exprStmt, lit, rt, rtCall } from '../../ir/build';
import type { JsExpr, JsId, JsStmt } from '../../ir/nodes';
import { holdsObjects } from '../analysis';
import { ME } from '../context';
import { LowerError } from '../errors';
import { recordFrom, type Conversion } from '../expr/conversion';
import { callMethod, objectLast } from '../expr/receiver';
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
			const indices = array(held.list(given.slice(0, values.length), values, source));
			const store = rtCall(set ? 'mset' : 'mlet', object, name, indices, value);
			return [exprStmt(this.L.settle(store))];
		}
		const id = this.L.ctx.program.procs.get(proc);
		if (!id) throw new LowerError(`No code for ${proc.qualifiedName}`, target.span);
		// Early bound, Office evaluates the object, then the right side, then the arguments.
		const last = objectLast(this.L, [...given, source]);
		const found = target.kind === 'MemberAccess' ? target.object : null;
		const t = this.hoist(held.lend(value, last ? [...given, found] : given));
		const backs: JsId[] = [];
		const stored = { source, value: t.ref, conversion: this.valueConversion(proc, source) };
		const { args, drops } = this.L.calls.native.lower(proc, site, backs, stored);
		const receiver = this.receiver(target, proc, [...given, source], drops);
		const r = last ? { pre: [], ref: receiver } : this.evaluated(receiver);
		const callExpr = callMethod(this.L, id, r.ref, args, [...given, source], true);
		const called = this.L.settleProc(callExpr, this.L.ctx.program.isAsync(proc));
		return [
			...r.pre,
			...t.pre,
			exprStmt(backs.length > 0 ? rtCall('back', called, ...backs) : called),
		];
	}

	/** The object of the call evaluated first, and found to be Nothing last. */
	private evaluated(receiver: JsExpr | null): { pre: JsStmt[]; ref: JsExpr | null } {
		const object = receiver?.k === 'call' ? receiver.args[0] : undefined;
		if (!object) return { pre: [], ref: receiver };
		const { pre, ref } = this.hoist(object);
		return { pre, ref: rtCall('self', ref) };
	}

	/** Evaluates `e` now into a temporary, so what follows is evaluated after it. */
	hoist(e: JsExpr): { pre: JsStmt[]; ref: JsExpr } {
		if (e.k === 'lit') return { pre: [], ref: e };
		const t = this.L.ctx.declare(this.L.ctx.temp('rhs'));
		return { pre: [exprStmt(assign(t, e))], ref: t };
	}

	/**
	 * What a Property Let or Set does with the value it is given. A typed parameter converts an object
	 * to its simple value (read here, awaited when a default member answers later); a Variant or
	 * object parameter takes it as it is.
	 */
	private valueConversion(proc: BoundProcedure, source: Expression | null): Conversion {
		const last = proc.params[proc.params.length - 1];
		if (!last) throw new LowerError(`${proc.name} has no value parameter`, null);
		const sigs = this.L.ctx.program.sigs;
		const repr = sigs.repr(last);
		const typed = !isVariant(last.type) && last.type.kind !== 'object';
		const value = (x: JsExpr): Lowered => ({
			expr: x,
			repr: { kind: 'value', vt: 12 },
			type: VARIANT,
		});
		const take = (x: JsExpr): JsExpr => {
			const stored = this.L.coerce.toRepr({ ...value(x), type: last.type }, repr);
			if (!sigs.byRef(last)) return stored;
			return this.L.calls.args.cell(
				this.L.coerce.toValue({ expr: stored, repr, type: last.type }),
				holdsObjects(last.type),
			);
		};
		const from = source ? this.L.typeOf(source) : VARIANT;
		const record = recordFrom(this.L, last.type, from);
		if (record) {
			const take = (x: JsExpr): JsExpr =>
				sigs.byRef(last)
					? this.L.calls.args.cell(record.take(x), holdsObjects(last.type))
					: record.take(x);
			return { ...record, take };
		}
		const { kind } = from;
		if (!typed) return { take };
		if (kind !== 'variant' && kind !== 'object') return { take, fails: true };
		return { ask: (x) => this.L.scalar(value(x)).expr, take, asks: true, fails: true };
	}

	private receiver(
		target: Expression,
		proc: BoundProcedure,
		later: readonly (Expression | null | undefined)[],
		drops: boolean,
	): JsExpr | null {
		const module = proc.module;
		if (!module.hasMe) return null;
		if (module.kind === 'document' && module !== this.L.ctx.module) {
			return this.L.exprs.names.document(module);
		}
		if (target.kind === 'MemberAccess')
			return rtCall(
				'self',
				objectLast(this.L, later)
					? this.object(target)
					: this.L.held.lend(this.object(target), later, drops),
			);
		return ME;
	}

	object(target: Expression): JsExpr {
		if (target.kind === 'MemberAccess') return this.L.exprs.names.object(target);
		return this.L.value(target);
	}
}
