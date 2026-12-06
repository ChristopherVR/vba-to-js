// Let and Set assignments ([MS-VBAL] 5.4.3.8, 5.4.3.9): to a variable's place, an array element,
// a UDT field, a property of a compiled class or module (its Property Let/Set procedure, called
// natively), a late-bound member, or a name only the host knows.
import type { AssignmentStatement, Expression } from 'vba-interpreter/lang';
import type { Binding, BoundProcedure, CallSite, PropertyGroup } from 'vba-interpreter/semantic';
import { interfaceMember as qualified } from '../../abi/interface-member';
import {
	array,
	arrow,
	assign,
	call,
	exprStmt,
	lit,
	method,
	prop,
	rt,
	rtCall,
} from '../../ir/build';
import type { JsExpr, JsStmt } from '../../ir/nodes';
import { ME } from '../context';
import { LowerError } from '../errors';
import { holdsObjects } from '../analysis';
import type { Lowering } from '../lowering';
import type { Lowered } from '../repr';

const EMPTY_SITE: CallSite = { params: [], rest: [] };

export class AssignmentLowerer {
	constructor(private readonly L: Lowering) {}

	lower(s: AssignmentStatement): JsStmt[] {
		const set = s.assignment === 'Set';
		const rhs = this.L.expr(s.value);
		const value = set ? rtCall('setv', this.L.coerce.toValue(rhs)) : null;
		return this.store(s.target, rhs, value, set);
	}

	/**
	 * Stores into `target`. `setValue` is the checked object Value of a Set; for a Let, `rhs` is
	 * coerced to what the target holds (an object on the right of a Let gives its default value).
	 */
	store(target: Expression, rhs: Lowered, setValue: JsExpr | null, set: boolean): JsStmt[] {
		const b = this.L.ctx.bound.binding(target) ?? null;
		const place = b ? this.L.exprs.names.place(b) : null;
		if (place && (target.kind === 'Name' || target.kind === 'MemberAccess')) {
			if (set) return [place.write(setValue as JsExpr), ...this.connect(b, place.read())];
			if (place.type.kind === 'object') {
				// `x = 5` on an object variable assigns the object's default member.
				const obj = place.read();
				return [
					exprStmt(this.L.settle(rtCall('mlet', obj, lit(''), array([]), this.letValue(rhs)))),
				];
			}
			if (place.type.kind === 'udt') {
				// A UDT variable is storage: the fields are copied in, the record keeps its identity.
				return [exprStmt(rtCall('udtInto', place.read(), this.letValue(rhs)))];
			}
			if (place.repr.kind === 'array') {
				const vt = lit(place.repr.elemVt);
				// The old array's objects are released when objects are counted.
				const old = this.L.ctx.program.lifetimes ? [place.read()] : [];
				return [place.write(rtCall('assignArr', vt, this.letValue(rhs), ...old))];
			}
			const scalar = place.type.kind === 'scalar' ? place.type : null;
			if (scalar?.fixedLength) {
				const n = this.L.raw(scalar.fixedLength, 3);
				const s = rtCall('fixLen', this.L.coerce.toRaw(this.L.scalar(rhs), 8), n);
				return [place.write(rtCall('vStr', s))];
			}
			return [place.write(this.L.coerce.toRepr(this.L.scalar(rhs), place.repr))];
		}
		const value = setValue ?? this.letValue(rhs);
		switch (target.kind) {
			case 'CallOrIndex':
				return this.indexed(target, value, set);
			case 'MemberAccess':
				return this.member(target, b, value, set);
			case 'Name':
				return this.named(target, b, value, set);
			default:
				throw new LowerError('This expression cannot be assigned to', target.span);
		}
	}

	/** After `Set x = obj` on a WithEvents variable: connect obj's events to x's handlers. */
	private connect(b: Binding | null, value: JsExpr): JsStmt[] {
		if (b?.kind !== 'variable' || !b.symbol.withEvents) return [];
		const slot = this.L.ctx.program.eventSlots.get(b.symbol);
		if (!slot) return [];
		const target = slot.field ? prop(prop(ME, 'f'), slot.field) : (slot.id as JsExpr);
		const self = this.L.ctx.module.hasMe ? ME : lit(null);
		return [exprStmt(method(target, 'bind', value, slot.handlers, self))];
	}

	/**
	 * A Let's right side as a Value, objects replaced by their default value. Not copied: it goes to
	 * a runtime store (element, field, member, `assignArr`), and runtime stores copy.
	 */
	private letValue(rhs: Lowered): JsExpr {
		return this.L.coerce.toValue(this.L.scalar(rhs));
	}

	private indexed(
		target: Extract<Expression, { kind: 'CallOrIndex' }>,
		value: JsExpr,
		set: boolean,
	): JsStmt[] {
		const inv = this.L.calls.invocation(target);
		switch (inv.kind) {
			case 'index': {
				// A declared array evaluates the right side before the indexes (a Variant holding an
				// array, the `dynamic` case, evaluates the indexes first).
				const t = this.hoist(value);
				const store = method(
					this.L.calls.arrayOf(target.target),
					'set',
					this.L.calls.args.indices(target.args),
					t.ref,
				);
				return [...t.pre, exprStmt(store)];
			}
			case 'call':
				return this.property(target.target, inv.group, inv.site, value, set);
			case 'member': {
				const tb = this.L.ctx.bound.binding(target.target);
				if (tb?.kind === 'dynamic') {
					return [this.dynamic(tb, this.L.calls.args.late(target.args).values, value)];
				}
				const object = this.object(target.target);
				const { values } = this.L.calls.args.late(target.args);
				return [
					exprStmt(
						this.L.settle(
							rtCall(
								set ? 'mset' : 'mlet',
								object,
								lit(this.L.memberName(target.target, inv.name)),
								values,
								value,
							),
						),
					),
				];
			}
			case 'dynamic': {
				const b = this.L.ctx.bound.binding(target.target);
				const { values } = this.L.calls.args.late(target.args);
				if (b?.kind === 'dynamic') return [this.dynamic(b, values, value)];
				const v = this.L.value(target.target);
				const store = set ? 'idxSet' : 'idxLet';
				return [exprStmt(this.L.settle(rtCall(store, v, values, value, rt('ix'))))];
			}
			default:
				throw new LowerError('This call cannot be assigned to', target.span);
		}
	}

	private member(
		target: Extract<Expression, { kind: 'MemberAccess' }>,
		b: Binding | null,
		value: JsExpr,
		set: boolean,
	): JsStmt[] {
		switch (b?.kind) {
			case 'udtField': {
				// A UDT field does not count references: an object stored there is never terminated.
				const stored =
					this.L.ctx.program.lifetimes && holdsObjects(b.field.type) ? rtCall('esc', value) : value;
				const udt = prop(this.L.exprs.names.object(target), 'v');
				return [exprStmt(method(udt, 'set', lit(b.field.name), stored))];
			}
			case 'procedure':
				return this.property(target, b.group, EMPTY_SITE, value, set);
			case 'member':
			case 'errMember': {
				const object = b.kind === 'errMember' ? rt('errObj') : this.L.exprs.names.object(target);
				const store = rtCall(
					set ? 'mset' : 'mlet',
					object,
					lit(this.L.memberName(target, b.name)),
					array([]),
					value,
				);
				return [exprStmt(b.kind === 'errMember' ? store : this.L.settle(store))];
			}
			default:
				return this.named(target, b, value, set);
		}
	}

	private named(target: Expression, b: Binding | null, value: JsExpr, set: boolean): JsStmt[] {
		if (b?.kind === 'procedure') return this.property(target, b.group, EMPTY_SITE, value, set);
		if (b?.kind === 'dynamic') return [this.dynamic(b, array([]), value)];
		throw new LowerError(`Cannot assign to ${b?.kind ?? 'this name'}`, target.span);
	}

	private dynamic(b: Extract<Binding, { kind: 'dynamic' }>, args: JsExpr, value: JsExpr): JsStmt {
		const me = b.document && this.L.ctx.module.kind === 'document' ? ME : lit(null);
		let fallback: JsExpr = lit(null);
		if (b.fallback) {
			const place = this.L.places.variable(b.fallback);
			const v = this.L.ctx.temp('v');
			const stored = this.L.coerce.toRepr(
				{ expr: v, repr: { kind: 'value', vt: 12 }, type: b.fallback.type },
				place.repr,
			);
			fallback = arrow([v], [place.write(stored)]);
		}
		return exprStmt(this.L.settle(rtCall('dynLet', me, lit(b.name), args, value, fallback)));
	}

	/** `Prop(args) = v` / `Set Prop = v`: the Property Let or Set procedure, called natively. */
	private property(
		target: Expression,
		group: PropertyGroup,
		site: CallSite,
		value: JsExpr,
		set: boolean,
	): JsStmt[] {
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
			const store = rtCall(set ? 'mset' : 'mlet', this.object(target), name, array(values), value);
			return [exprStmt(this.L.settle(store))];
		}
		const id = this.L.ctx.program.procs.get(proc);
		if (!id) throw new LowerError(`No code for ${proc.qualifiedName}`, target.span);
		// Early bound, Office evaluates the object, then the right side, then the arguments.
		const receiver = this.receiver(target, proc);
		const r = receiver && receiver !== ME ? this.hoist(receiver) : { pre: [], ref: receiver };
		const t = this.hoist(value);
		const args = this.L.calls.args.native(proc, site).slice(0, proc.params.length - 1);
		args.push(this.valueArg(proc, t.ref));
		const callExpr = call(id, ...(r.ref ? [r.ref] : []), ...args);
		return [
			...r.pre,
			...t.pre,
			exprStmt(this.L.settleProc(callExpr, this.L.ctx.program.isAsync(proc))),
		];
	}

	/** Evaluates `e` now into a temporary, so what follows is evaluated after it. */
	private hoist(e: JsExpr): { pre: JsStmt[]; ref: JsExpr } {
		if (e.k === 'lit') return { pre: [], ref: e };
		const t = this.L.ctx.declare(this.L.ctx.temp('rhs'));
		return { pre: [exprStmt(assign(t, e))], ref: t };
	}

	private valueArg(proc: BoundProcedure, value: JsExpr): JsExpr {
		const last = proc.params[proc.params.length - 1];
		if (!last) throw new LowerError(`${proc.name} has no value parameter`, null);
		const sigs = this.L.ctx.program.sigs;
		if (sigs.byRef(last)) return rtCall('tmp', value);
		return this.L.coerce.toRepr(
			{ expr: value, repr: { kind: 'value', vt: 12 }, type: last.type },
			sigs.repr(last),
		);
	}

	private receiver(target: Expression, proc: BoundProcedure): JsExpr | null {
		const module = proc.module;
		if (!module.hasMe) return null;
		if (module.kind === 'document' && module !== this.L.ctx.module) {
			return this.L.exprs.names.document(module);
		}
		if (target.kind === 'MemberAccess') return rtCall('self', this.object(target));
		return ME;
	}

	private object(target: Expression): JsExpr {
		if (target.kind === 'MemberAccess') return this.L.exprs.names.object(target);
		return this.L.value(target);
	}
}
