// `Set list(Next()) = Make()` and `rows(Next()).Total = Sum()`: VBA evaluates the right side before
// the subscripts of the place it goes to, JavaScript the other way round. Where that can show,
// the store is written `vbStoreProperty(Make(), (nextValue) => list[Next()] = nextValue)`.
import type { AssignmentStatement, Expression } from 'vba-interpreter/lang';
import { assign, call, id, type Expr } from '../ts/ast';
import type { BodyTranslator } from './body';
import { callsOut } from './lifetime';

/** The subscripts of declared arrays that `place` is reached through. */
function subscripts(e: Expression | null, isIndex: (e: Expression) => boolean): Expression[] {
	const out: Expression[] = [];
	for (let at = e; at;) {
		if (at.kind === 'CallOrIndex' && isIndex(at)) {
			for (const a of at.args) if (a.value) out.push(a.value);
			at = at.target;
		} else at = at.kind === 'MemberAccess' ? at.object : null;
	}
	return out;
}

/** Whether it shows that `value` is evaluated before `indices`. */
export function orderShows(
	{ ctx: { bound, facts } }: BodyTranslator,
	value: Expression,
	indices: readonly Expression[],
): boolean {
	/** What nothing the statement runs can change. */
	const fixed = (e: Expression): boolean => {
		if (e.kind === 'Me' || e.kind.endsWith('Literal')) return true;
		if (e.kind === 'Paren') return fixed(e.expression);
		if (e.kind === 'Unary') return fixed(e.operand);
		if (e.kind === 'Binary') return fixed(e.left) && fixed(e.right);
		if (e.kind !== 'Name') return false;
		const b = bound.binding(e);
		if (b?.kind === 'const' || b?.kind === 'enumMember' || b?.kind === 'libraryConstant')
			return true;
		if (b?.kind === 'param')
			return b.symbol.passing === 'ByVal' && !facts.cells.has(b.symbol as never);
		return b?.kind === 'variable' && b.symbol.scope === 'local' && !facts.cells.has(b.symbol);
	};
	return callsOut(bound, value)
		? !indices.every(fixed)
		: !fixed(value) && indices.some((e) => callsOut(bound, e));
}

/** `vbStoreProperty(value, (nextValue) => store(nextValue))`. */
export function storeLater(body: BodyTranslator, value: Expr, store: (value: Expr) => Expr): Expr {
	const name = body.proc.fresh('nextValue', true);
	body.ctx.imports.reserveLocal(name);
	return call(body.x.helper('vbStoreProperty'), [
		value,
		{ kind: 'arrow', params: [{ name }], body: store(id(name)) },
	]);
}

/** The store of `value` into `place`, the target of `s`, with the value evaluated first. */
export function valueFirst(
	body: BodyTranslator,
	s: AssignmentStatement,
	place: Expr,
	value: Expr,
): Expr {
	const isIndex = (e: Expression) => body.ctx.bound.invocation(e)?.kind === 'index';
	return orderShows(body, s.value, subscripts(s.target, isIndex))
		? storeLater(body, value, (next) => assign(place, next))
		: assign(place, value);
}
