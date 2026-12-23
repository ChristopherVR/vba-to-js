// `Set list(Next()) = Make()` and `rows(Next()).Total = Sum()`: VBA evaluates the right side before
// the subscripts of the place it goes to, JavaScript the other way round. Where that can show,
// the store is written `vbStoreProperty(Make(), (nextValue) => list[Next()] = nextValue)`.
import type { AssignmentStatement, Expression } from 'vba-interpreter/lang';
import type { BoundProgram } from 'vba-interpreter/semantic';
import { assign, call, id, type Expr } from '../ts/ast';
import type { BodyTranslator } from './body';
import { callsOut, makesObject } from './lifetime';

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

/** Whether an error may be handled here, so that the one raised first counts. */
export const checksOrder = ({ ctx, proc }: BodyTranslator): boolean =>
	ctx.options.overflowChecks ?? proc.jumps.trapsErrors;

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
	if (callsOut(bound, value)) return !indices.every(fixed);
	// `Set list(Next()) = score`, `score` a cell of `As New`, makes the object first.
	return (!fixed(value) || makesObject(bound, value)) && indices.some((e) => callsOut(bound, e));
}

/**
 * Whether it shows that `rows[i].Total = Sum()` finds the row before `Sum` runs: a row that does not
 * exist raises error 9 then, not after. For an index that may exist, `overflowChecks` asks for it.
 */
function failureShows(
	{ ctx }: BodyTranslator,
	s: AssignmentStatement,
	isIndex: (e: Expression) => boolean,
): boolean {
	if (!callsOut(ctx.bound, s.value)) return false;
	if (ctx.options.overflowChecks) return subscripts(s.target, isIndex).length > 0;
	for (let at: Expression | null = s.target; at;) {
		if (at.kind === 'CallOrIndex' && isIndex(at)) {
			if (isOutside(ctx.bound, at)) return true;
			at = at.target;
		} else at = at.kind === 'MemberAccess' ? at.object : null;
	}
	return false;
}

/** Whether a literal subscript is outside the literal bounds its array is declared with. */
function isOutside(bound: BoundProgram, e: Extract<Expression, { kind: 'CallOrIndex' }>): boolean {
	const b = e.target.kind === 'Name' ? bound.binding(e.target) : undefined;
	const bounds = b?.kind === 'variable' ? (b.symbol.bounds ?? []) : [];
	const number = (n: Expression | null | undefined) =>
		n?.kind === 'NumberLiteral' ? n.value : undefined;
	return bounds.some(({ lower, upper }, i) => {
		const at = number(e.args[i]?.value) ?? NaN;
		return at > (number(upper) ?? NaN) || at < (number(lower) ?? NaN);
	});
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
	return orderShows(body, s.value, subscripts(s.target, isIndex)) || failureShows(body, s, isIndex)
		? storeLater(body, value, (next) => assign(place, next))
		: assign(place, value);
}
