// Names and member accesses read for their value, lowered from their semantic binding: a
// variable's place, a constant's identifier, a library constant's literal, a host global, a
// document module's instance, a UDT field or a late-bound member of an object.
import type { Expression, MemberAccess, NameExpression } from 'vba-interpreter/lang';
import type {
	Binding,
	BoundModule,
	ConstSymbol,
	EnumMemberSymbol,
	UdtFieldSymbol,
	VariableSymbol,
} from 'vba-interpreter/semantic';
import { OBJECT, VARIANT } from 'vba-interpreter/semantic';
import { array, arrow, bin, cond, lit, method, prop, rt, rtCall, seq } from '../../ir/build';
import type { JsExpr } from '../../ir/nodes';
import { ME } from '../context';
import { overflows } from '../enum-members';
import { LowerError } from '../errors';
import type { Lowering } from '../lowering';
import type { Place } from '../places';
import { storageVtOf, type Lowered } from '../repr';
import { createObject } from './objects';

const valueOf = (expr: JsExpr, vt = 12): Lowered => ({
	expr,
	repr: { kind: 'value', vt },
	type: vt === 9 ? OBJECT : VARIANT,
});

export class NameLowerer {
	constructor(private readonly L: Lowering) {}

	name(e: NameExpression): Lowered {
		return this.bound(e, this.binding(e));
	}

	member(e: MemberAccess): Lowered {
		const b = this.binding(e);
		switch (b.kind) {
			case 'udtField':
				return this.udtField(e, b.field);
			case 'member':
				return valueOf(
					this.L.settle(
						rtCall('mget', this.object(e), lit(this.L.memberName(e, b.name)), array([])),
					),
				);
			case 'errMember':
				return valueOf(rtCall('mget', rt('errObj'), lit(b.name), array([])));
			default:
				return this.bound(e, b);
		}
	}

	/** The object a member access applies to: its qualifier, or the innermost With subject. */
	object(e: MemberAccess | Extract<Expression, { kind: 'DictionaryAccess' }>): JsExpr {
		if (e.object) return this.L.value(e.object);
		const block = this.L.ctx.bound.withBlock(e);
		const temp = block ? this.L.ctx.withTemps.get(block.id) : undefined;
		if (!temp) throw new LowerError('A .member outside a With block', e.span);
		const place = block !== null && block !== undefined && this.L.ctx.withRefs.has(block.id);
		const read = (subject: JsExpr): JsExpr => (place ? method(subject, 'get') : subject);
		if (!this.L.ctx.flat) return read(temp);
		// A jump or a failed With enters the block without a subject: error 91.
		const record = block?.subjectType.kind === 'udt';
		return read(bin('||', temp, record ? rtCall('raise', lit(91)) : rt('NOTHING')));
	}

	binding(e: Expression): Binding {
		const b = this.L.ctx.bound.binding(e);
		if (!b) throw new LowerError('Unbound name', e.span);
		return b;
	}

	/** The place a binding names (variables, parameters, results), or null. */
	place(b: Binding): Place | null {
		switch (b.kind) {
			case 'variable':
			case 'implicit':
			case 'result':
				return this.L.places.variable(b.symbol);
			case 'param':
				return this.L.places.param(b.symbol);
			default:
				return null;
		}
	}

	private bound(e: Expression, b: Binding): Lowered {
		const place = this.place(b);
		if (place) {
			const symbol = b.kind === 'param' ? null : (b as { symbol: VariableSymbol }).symbol;
			const read = symbol?.isNew ? this.autoNew(place, symbol) : place.read();
			return { expr: read, repr: place.repr, type: place.type };
		}
		switch (b.kind) {
			case 'const':
			case 'enumMember':
				return this.constant(e, b.symbol);
			case 'libraryConstant': {
				const v = b.entry.value;
				// `vbNullString` has the address 0, which "" does not.
				if (v === '' && this.L.ctx.program.analysis.usesAddresses)
					return { expr: rt('NS'), repr: { kind: 'value', vt: 8 }, type: b.entry.type };
				return typeof v === 'number'
					? { expr: lit(v), repr: { kind: 'raw', vt: 3 }, type: b.entry.type }
					: { expr: lit(v), repr: { kind: 'raw', vt: 8 }, type: b.entry.type };
			}
			case 'libraryObject':
				if (b.entry.name === 'Err') return valueOf(rt('errObj'), 9);
				if (b.entry.name === 'Debug') return valueOf(rt('dbgObj'), 9);
				return valueOf(rtCall('raise', lit(424)));
			case 'procedure':
			case 'libraryFunction':
				return this.L.calls.value(e, e, []);
			case 'declare':
				return this.L.calls.declared(b.symbol, []);
			case 'hostGlobal':
				return valueOf(this.formAlias(rtCall('global', lit(b.name))), 9);
			case 'documentObject':
				return valueOf(this.documentValue(b.module), 9);
			case 'me':
				return valueOf(prop(ME, 'value'), 9);
			case 'class': {
				const cls = this.L.ctx.program.classes.get(b.module);
				if (!cls || (!b.module.predeclared && b.module.kind !== 'form'))
					return valueOf(rtCall('raise', lit(424)));
				return valueOf(
					this.L.ctx.isAsync ? this.L.settle(rtCall('pre', cls)) : rtCall('sy', rtCall('pre', cls)),
					9,
				);
			}
			case 'dynamic':
				return valueOf(this.L.settle(this.dynamic(b, [], false)));
			case 'unresolved':
				return valueOf(rtCall('raise', lit(b.number)));
			case 'module':
			case 'enum':
				return valueOf(rtCall('raise', lit(424)));
			default:
				throw new LowerError(`${b.kind} cannot be read as a value`, e.span);
		}
	}

	private documentValue(module: BoundModule): JsExpr {
		const doc = this.document(module);
		const value = prop(doc, 'value');
		if (!this.L.ctx.program.isLazyForm(module.name)) return value;
		return seq(this.L.settle(rtCall('uf', doc)), value);
	}

	/** A host global may be a form that loads on first use. */
	private formAlias(global: JsExpr): JsExpr {
		return this.L.ctx.program.options.lazyForms?.size
			? this.L.settle(rtCall('ufo', global))
			: global;
	}

	/** A document module's instance identifier. */
	document(module: BoundModule): JsExpr {
		const id = this.L.ctx.program.documents.get(module);
		if (!id) throw new LowerError(`No document instance for ${module.name}`, null);
		return id;
	}

	/** `$.dyn(me, name, args, fallback, call)` for a name declared nowhere. */
	dynamic(
		b: Extract<Binding, { kind: 'dynamic' }>,
		args: readonly JsExpr[],
		call: boolean,
		named: JsExpr | null = null,
	): JsExpr {
		const me = b.document && this.L.ctx.module.hasMe ? ME : lit(null);
		const fallback = b.fallback
			? this.fallbackReader(b.fallback, args.length > 0 || named !== null)
			: lit(null);
		const names = named ? [named] : [];
		return rtCall('dyn', me, lit(b.name), array(args), fallback, lit(call), ...names);
	}

	/** A reference to a name declared nowhere: the implicit variable, when no host has the name. */
	dynamicRef(b: Extract<Binding, { kind: 'dynamic' }>): JsExpr {
		const me = b.document && this.L.ctx.module.hasMe ? ME : lit(null);
		const place = this.L.places.variable(b.fallback as VariableSymbol);
		return rtCall('dynRef', me, lit(b.name), place.ref());
	}

	private fallbackReader(v: VariableSymbol, indexed: boolean): JsExpr {
		const place = this.L.places.variable(v);
		const value = this.L.coerce.toValue({ expr: place.read(), repr: place.repr, type: v.type });
		if (!indexed) return arrow([], value);
		const args = this.L.ctx.temp('indices');
		const names = this.L.ctx.temp('names');
		return arrow([args, names], rtCall('idx', value, args, names));
	}

	private constant(e: Expression, symbol: ConstSymbol | EnumMemberSymbol): Lowered {
		// Error 6 where the member after 2147483647 is used, not when the program loads.
		if (symbol.kind === 'enumMember' && overflows(symbol))
			return {
				expr: rtCall('raise', lit(6)),
				repr: { kind: 'raw', vt: 3 },
				type: this.L.typeOf(e),
			};
		const local = symbol.kind === 'const' ? this.L.ctx.frame.get(symbol) : undefined;
		const id = local ?? this.L.ctx.program.consts.get(symbol);
		const repr = this.L.ctx.program.constReprs.get(symbol);
		if (!id || !repr) throw new LowerError('Constant used before its declaration', e.span);
		return { expr: id, repr, type: this.L.typeOf(e) };
	}

	/** `u.field`: the runtime `Udt` keeps fields coerced to their declared type. */
	private udtField(e: MemberAccess, field: UdtFieldSymbol): Lowered {
		const holder = prop(this.object(e), 'v');
		const vt = field.bounds ? 8192 : storageVtOf(field.type);
		// A field declared As New gets its object when it is read.
		const made = field.isNew && field.type.kind === 'object' && !field.bounds;
		return {
			expr: made
				? this.L.settle(rtCall('fieldN', holder, lit(field.name)))
				: method(holder, 'get', lit(field.name)),
			repr: { kind: 'value', vt },
			type: field.bounds ? VARIANT : field.type,
		};
	}

	/**
	 * A reference to an `As New` variable: whoever reads it while it is Nothing makes the object. One
	 * of a form or of a class the host makes is made before the reference is passed.
	 */
	autoNewRef(place: Place, v: VariableSymbol): JsExpr {
		if (v.type.kind !== 'object') return place.ref();
		const module = v.type.classModule ? this.L.ctx.bound.module(v.type.classModule) : null;
		if (!module || module.kind === 'form') return seq(this.autoNew(place, v), place.ref());
		return place.ref(arrow([], createObject(this.L.ctx.program, v.type)));
	}

	/** `Dim x As New C`: reading `x` while it is Nothing creates the object first. */
	private autoNew(place: Place, v: VariableSymbol): JsExpr {
		if (v.type.kind !== 'object') return place.read();
		const created = this.L.exprs.objects.newOf(v.type);
		return this.created(place, created);
	}

	private created(place: Place, created: JsExpr): JsExpr {
		const isNothing = bin('===', prop(place.read(), 'v'), lit(null));
		return cond(isNothing, place.assign(created), place.read());
	}
}
