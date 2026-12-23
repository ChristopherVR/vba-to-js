// What makes of an evaluated argument what a parameter takes, with what that can do: fail, read a
// default member, check an object's class, copy an array.
import type { Expression } from 'vba-interpreter/lang';
import type { ParamSymbol } from 'vba-interpreter/semantic';
import { lit, rtCall } from '../../ir/build';
import type { JsExpr } from '../../ir/nodes';
import type { Lowering } from '../lowering';
import type { Lowered, Repr } from '../repr';

export interface Conversion {
	/** Reads the default member of an object, which may run code and answer later. */
	readonly ask?: (x: JsExpr) => JsExpr;
	/** The rest: what `ask` gave (or the argument) as the parameter takes it. */
	readonly take: (x: JsExpr) => JsExpr;
	readonly asks?: boolean;
	readonly fails?: boolean;
	/** Fails for an object of another class, or what is no object. */
	readonly checks?: boolean;
	/** An array or a record is copied as it is then. */
	readonly copies?: boolean;
}

export const SAME: Conversion = { take: (x) => x };

/** An argument of the by-value form of `p`: the value, a checked object, a converted scalar. */
export function conversionTo(
	L: Lowering,
	p: ParamSymbol,
	from: Lowered,
	e: Expression,
): Conversion {
	const type = L.typeOf(e);
	const name = L.checkedClass(p.type, type);
	const value = (x: JsExpr): JsExpr => L.coerce.toValue({ ...from, expr: x });
	if (p.type.kind === 'object' && type.kind !== 'object') {
		const take = (x: JsExpr): JsExpr => rtCall('putObject', value(x), lit(name ?? undefined));
		return { take, checks: true, fails: true };
	}
	const to = L.ctx.program.sigs.repr(p);
	const typed = to.kind === 'raw' || (to.kind === 'value' && to.vt !== 9 && to.vt !== 12);
	// The simple value has no default member to read once it was read.
	const { simple: _known, ...open } = from;
	const asks = typed && L.scalar(from) !== from;
	const given: Lowered = asks ? { ...open, repr: { kind: 'value', vt: 12 } } : from;
	const converted = (x: JsExpr): JsExpr => L.coerce.toRepr({ ...given, expr: x }, to);
	if (name !== null)
		return { take: (x) => rtCall('setv', converted(x), lit(name)), checks: true, fails: true };
	return {
		take: converted,
		...(asks ? { ask: (x: JsExpr) => L.scalar({ ...from, expr: x }).expr, asks } : {}),
		fails: canFail(given, to),
		copies: to.kind === 'value' && copied(given),
	};
}

const copied = (l: Lowered): boolean =>
	l.repr.kind !== 'raw' && l.type.kind !== 'scalar' && l.type.kind !== 'object';

/** Whether a value of another type than the parameter's may not convert. */
function canFail(from: Lowered, to: Repr): boolean {
	if (to.kind === 'array') return true;
	if (to.vt === 9 || to.vt === 12 || to.vt === 8192 || to.vt === 36) return false;
	const vt = from.repr.kind === 'array' ? -1 : from.repr.vt;
	if (vt === to.vt) return false;
	if (from.repr.kind !== 'raw') return true;
	if (to.vt === 8 || to.vt === 11) return vt === 8 && to.vt === 11;
	return !((vt === 2 && (to.vt === 3 || to.vt === 5)) || (vt === 3 && to.vt === 5) || vt === 11);
}
