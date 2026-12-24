// Where a variable lives and how to read, write and reference it. Lowering asks `PlaceResolver`
// for the place of a bound variable, parameter or function result; each place hides whether the
// value is a JS local, a program-level variable, an instance field or a ByRef reference.
import type { ParamSymbol, StaticType, VariableSymbol } from 'vba-interpreter/semantic';
import { arrow, assign, block, exprStmt, lit, method, prop, rtCall, seq } from '../ir/build';
import type { JsExpr, JsId, JsStmt } from '../ir/nodes';
import { holdsObjects } from './analysis';
import { checkedClass } from './checked-class';
import { ME, type ProcContext } from './context';
import { Coercer } from './coerce';
import { FRAME } from './internal';
import { settle } from './settle';
import { reprOf, boundaryReprOf, type Repr } from './repr';

export interface Place {
	readonly repr: Repr;
	readonly type: StaticType;
	/** The value, in `repr`. */
	read(): JsExpr;
	/** Stores `value`, which is already in `repr` (Let-coerced by the caller). */
	write(value: JsExpr): JsStmt;
	/** `write` as an expression whose value is the stored value. */
	assign(value: JsExpr): JsExpr;
	/**
	 * A runtime `Ref` to the place, for a ByRef argument. `create` makes the object of a variable
	 * declared As New when it is read without one.
	 */
	ref(create?: JsExpr): JsExpr;
}

const coercer = new Coercer();

/** `Ref` setter body: Let-coerces the incoming Value (the runtime's `refOf` already copied it). */
function fromValue(v: JsExpr, repr: Repr): JsExpr {
	return coercer.toRepr(
		{ expr: v, repr: { kind: 'value', vt: 12 }, type: { kind: 'variant' } },
		repr,
		false,
	);
}

/** A JS variable or an instance field: anything assignable in place. */
class SlotPlace implements Place {
	constructor(
		private readonly target: JsId | Extract<JsExpr, { k: 'prop' }>,
		readonly repr: Repr,
		readonly type: StaticType,
		private readonly ctx: ProcContext,
		private readonly symbol: VariableSymbol | ParamSymbol,
		/** Lives in the procedure's frame. */
		private readonly local = false,
	) {}

	read(): JsExpr {
		return this.target;
	}

	write(value: JsExpr): JsStmt {
		return exprStmt(this.assign(value));
	}

	assign(value: JsExpr): JsExpr {
		return assign(this.target, this.counted(value));
	}

	ref(create?: JsExpr): JsExpr {
		const ref = this.reference(create);
		const key = this.ctx.program.analysis.usesAddresses ? this.key() : null;
		return key ? rtCall('kr', ref, key) : ref;
	}

	/** What stands for the variable when its address is asked for. */
	private key(): JsExpr {
		if (this.target.k === 'prop') return rtCall('vk', ME, lit(this.target.prop));
		if (!this.local) return rtCall('vk', lit(null), lit(this.target.name));
		this.ctx.usesFrameKeys = true;
		return rtCall('vk', FRAME, lit(this.target.name));
	}

	private reference(create: JsExpr | undefined): JsExpr {
		const v = this.ctx.temp('v');
		const asValue = coercer.toValue({ expr: this.target, repr: this.repr, type: this.type });
		return rtCall(
			create ? 'refN' : this.type.kind === 'object' ? 'refO' : 'ref',
			arrow([], asValue),
			arrow([v], [exprStmt(assign(this.target, this.counted(this.incoming(v), true)))]),
			...(create ? [create] : []),
			...(this.type.kind === 'variant' && this.ctx.program.analysis.marksVariants
				? [lit(true)]
				: []),
		);
	}

	/**
	 * With lifetimes on, a store of something that can be an object retains it and releases what
	 * it replaces (`$.sw(next, old)`: the new value is evaluated before the old one is read).
	 * Without them a Variant that a For Each may be walking checks that it is not (`$.hs`): one
	 * the procedure walks itself, or any variable another procedure can reach.
	 */
	private counted(value: JsExpr, byRef = false): JsExpr {
		const { lifetimes, analysis } = this.ctx.program;
		if (lifetimes && this.repr.kind === 'value' && holdsObjects(this.type))
			return rtCall('sw', value, this.target);
		if (this.repr.kind !== 'value' || this.repr.vt !== 12) return value;
		return analysis.walked.has(this.symbol) || (analysis.walked.size > 0 && (!this.local || byRef))
			? rtCall('hs', value, this.target)
			: value;
	}

	/**
	 * A value written back through the reference. A fixed-length string keeps its length (it
	 * always holds exactly that many characters), so the callee's longer or shorter string is
	 * padded or cut as a direct assignment would be.
	 */
	private incoming(v: JsExpr): JsExpr {
		if (this.repr.kind === 'array')
			return rtCall('assignArr', lit(this.repr.elemVt), v, this.target, lit(true));
		if (this.type.kind === 'object')
			return rtCall('setv', v, lit(checkedClass(this.type) ?? undefined));
		if (this.type.kind !== 'scalar' || this.type.fixedLength === null)
			return fromValue(v, this.repr);
		const text = coercer.toRaw({ expr: v, repr: { kind: 'value', vt: 12 }, type: this.type }, 8);
		const length = prop(prop(this.target, 'v'), 'length');
		return rtCall('vStr', rtCall('fixLen', text, length));
	}
}

/** A ParamArray: read as a whole, its elements are the caller's variables as they are now. */
class ParamArrayPlace extends SlotPlace {
	override read(): JsExpr {
		return rtCall('whole', super.read());
	}
}

/** A variable of a form that loads on first use: using it is one. */
class FormPlace implements Place {
	readonly repr: Repr;
	readonly type: StaticType;

	constructor(
		private readonly place: Place,
		private readonly load: JsExpr,
	) {
		this.repr = place.repr;
		this.type = place.type;
	}

	read(): JsExpr {
		return seq(this.load, this.place.read());
	}

	write(value: JsExpr): JsStmt {
		return exprStmt(this.assign(value));
	}

	assign(value: JsExpr): JsExpr {
		return seq(this.load, this.place.assign(value));
	}

	ref(create?: JsExpr): JsExpr {
		return seq(this.load, this.place.ref(create));
	}
}

/** A ByRef parameter: a runtime `Ref` the caller supplied. */
export class RefPlace implements Place {
	constructor(
		private readonly id: JsId,
		readonly repr: Repr,
		readonly type: StaticType,
		/** The procedure, when the variable may be one declared As New whose object has to wait. */
		private readonly waits: ProcContext | null = null,
		/** The procedure, when a store may be a Let to an object's default member that has to wait. */
		private readonly puts: ProcContext | null = null,
	) {}

	read(): JsExpr {
		const v = this.waits ? settle(this.waits, rtCall('rd', this.id)) : method(this.id, 'get');
		return this.repr.kind === 'raw'
			? coercer.toRaw({ expr: v, repr: { kind: 'value', vt: 12 }, type: this.type }, this.repr.vt)
			: v;
	}

	write(value: JsExpr): JsStmt {
		return exprStmt(this.assign(value));
	}

	/** Stores through the reference; the expression's value is the stored Value. */
	assign(value: JsExpr): JsExpr {
		const given = coercer.toValue({ expr: value, repr: this.repr, type: this.type });
		const own = reprOf(this.type);
		const v = own.kind === 'array' ? rtCall('arrFor', lit(own.elemVt), given) : given;
		return this.puts ? settle(this.puts, rtCall('wr', this.id, v)) : method(this.id, 'set', v);
	}

	ref(): JsExpr {
		return this.id;
	}
}

/**
 * A variable of a paused procedure or of its program, seen from a debugger's watch: a reference,
 * as a ByRef parameter is, whose assignment also answers what was stored.
 */
class WatchPlace extends RefPlace {
	override write(value: JsExpr): JsStmt {
		return exprStmt(super.assign(value));
	}

	override assign(value: JsExpr): JsExpr {
		return seq(super.assign(value), this.read());
	}
}

/** A parameter that can be given a variable declared As New. */
const holdsLazy = (t: StaticType): boolean => t.kind === 'object' || t.kind === 'variant';

export class PlaceResolver {
	constructor(private readonly ctx: ProcContext) {}

	/** The place of a parameter of the procedure being lowered. */
	param(p: ParamSymbol): Place {
		const id = this.frameId(p);
		const sigs = this.ctx.program.sigs;
		if (p.paramArray) return new ParamArrayPlace(id, sigs.repr(p), p.type, this.ctx, p, true);
		if (this.ctx.watched) return new WatchPlace(id, boundaryReprOf(p.type), p.type);
		if (sigs.byRef(p)) {
			const waits = this.ctx.program.analysis.lazyWaits && this.ctx.isAsync && holdsLazy(p.type);
			const puts =
				this.ctx.program.analysis.letsThrough && this.ctx.isAsync && p.type.kind === 'variant';
			return new RefPlace(
				id,
				boundaryReprOf(p.type),
				p.type,
				waits ? this.ctx : null,
				puts ? this.ctx : null,
			);
		}
		return new SlotPlace(id, sigs.repr(p), p.type, this.ctx, p, true);
	}

	/** The place of a variable (local, Static, module, instance or function result). */
	variable(v: VariableSymbol): Place {
		const place = this.slot(v);
		if (v.scope !== 'module' || !this.ctx.program.isLazyForm(v.module)) return place;
		const module = this.ctx.bound.module(v.module);
		const doc = module ? this.ctx.program.documents.get(module) : undefined;
		return doc ? new FormPlace(place, settle(this.ctx, rtCall('uf', doc))) : place;
	}

	/** The variable's own storage, whether or not its form is loaded. */
	slot(v: VariableSymbol): Place {
		const repr = reprOf(v.type);
		if (this.ctx.watched && !this.ctx.program.fields.has(v)) {
			const local = v.scope === 'local' || v.scope === 'result';
			const id = local ? this.frameId(v) : this.programId(v);
			return new WatchPlace(id, boundaryReprOf(v.type), v.type);
		}
		switch (v.scope) {
			case 'local':
			case 'result':
				return new SlotPlace(this.frameId(v), repr, v.type, this.ctx, v, true);
			case 'instance':
				return new SlotPlace(this.field(v), repr, v.type, this.ctx, v);
			case 'static':
				return this.ctx.module.perInstance
					? new SlotPlace(this.field(v), repr, v.type, this.ctx, v)
					: new SlotPlace(this.programId(v), repr, v.type, this.ctx, v);
			default:
				return new SlotPlace(this.programId(v), repr, v.type, this.ctx, v);
		}
	}

	private frameId(s: VariableSymbol | ParamSymbol): JsId {
		const id = this.ctx.frame.get(s);
		if (!id) throw new Error(`No frame slot for ${s.name}`);
		return id;
	}

	private programId(v: VariableSymbol): JsId {
		const id = this.ctx.program.moduleVars.get(v);
		if (!id) throw new Error(`No storage for module variable ${v.module}.${v.name}`);
		return id;
	}

	private field(v: VariableSymbol): Extract<JsExpr, { k: 'prop' }> {
		const key = this.ctx.program.fields.get(v);
		if (!key) throw new Error(`No field for ${v.module}.${v.name}`);
		return prop(prop(ME, 'f'), key);
	}
}

/** `{ stmts }` as one statement. */
export const blockOf = (stmts: readonly JsStmt[]): JsStmt =>
	stmts.length === 1 ? (stmts[0] as JsStmt) : block(stmts);
export { lit };
