// The end of a `For Each`: VBA empties the variable once the loop has gone through every element.
// The translation says so only where something can read the variable afterwards.
import { takesLent } from '../order/lent-element';
import type { Expression, ForEachStatement, Statement } from 'vba-interpreter/lang';
import { forEachChild } from 'vba-interpreter/lang';
import { assign, call, id, lit, str, type Expr } from '../ts/ast';
import type { BodyTranslator } from './body';
import { declaredClasses } from './coerce';
import type { ExpressionTranslator } from './expressions';
import { holdsObject } from './lifetime';
import { checksOrder } from './value-first';

type Node = Statement | Expression;

/** Whether the variable of `s` is read, or keeps an object alive, after the loop. */
function outlives({ x, proc, ctx, wrap }: BodyTranslator, s: ForEachStatement): boolean {
	const { bound } = ctx;
	const b = s.element.kind === 'Name' ? bound.binding(s.element) : undefined;
	if (b?.kind !== 'variable' && b?.kind !== 'implicit') return true;
	const { symbol } = b;
	if (symbol.scope !== 'local' || ('isStatic' in symbol && symbol.isStatic)) return true;
	if (proc.objectSlots && holdsObject(x.typeOf(s.element))) return true;
	let found = false;
	const names = (e: Node): boolean => {
		if (e.kind !== 'Name') return false;
		const other = bound.binding(e as Expression);
		return other !== undefined && 'symbol' in other && other.symbol === symbol;
	};
	const visit = (n: Node): void => {
		if (found) return;
		if (n.kind === 'ForEach' && names(n.element)) {
			// Its body reads the element the loop gave it, unless one that failed to start runs it.
			visit(n.collection);
			if (wrap) n.body.forEach(visit);
		} else if (names(n)) found = true;
		else forEachChild(n as never, visit as never);
	};
	proc.procedure.declaration.body.forEach(visit);
	return found;
}

/** `For Each v In v`. */
export function walksItself(
	x: ExpressionTranslator,
	{ element, collection }: ForEachStatement,
): boolean {
	if (element.kind !== 'Name' || collection.kind !== 'Name') return false;
	const [a, b] = [element, collection].map((e) => {
		const binding = x.ctx.bound.binding(e);
		return binding && 'symbol' in binding ? binding.symbol : undefined;
	});
	return a !== undefined && a === b;
}

/** What `each` and `openEach` are told of `s` (`EachMode`), if anything. */
export function eachMode(body: BodyTranslator, s: ForEachStatement): Expr[] {
	const { x, ctx } = body;
	const { bound, module } = ctx;
	const lent =
		!module.basic && takesLent(bound, s) ? [body.x.calls.args.refs.reference(s.element)] : [];
	if (walksItself(x, s)) return [lit('true'), ...lent];
	// Only a Variant can turn out to hold no object to walk.
	const object = x.typeOf(s.element).kind === 'object' && x.typeOf(s.collection).kind === 'variant';
	const mode = object && checksOrder(body) && !module.basic ? [str('object')] : [];
	return lent.length ? [id('undefined'), ...lent] : mode;
}

/** What the variable of `s` holds once the loop has ended. */
export const noElement = ({ x }: BodyTranslator, s: ForEachStatement): Expr =>
	x.typeOf(s.element).kind === 'object' ? x.helper('Nothing') : id('undefined');

/** `items` with what the variable `left` does at the end, and with an element it cannot hold. */
export function eachOf(body: BodyTranslator, s: ForEachStatement, items: Expr, left: Expr): Expr {
	const { x, ctx, wrap } = body;
	if (ctx.module.basic) return items;
	const type = x.typeOf(s.element);
	const checks = type.kind === 'object' && checksOrder(body);
	if (!checks && !outlives(body, s)) return items;
	const arrow = (value: Expr): Expr => ({ kind: 'arrow', params: [], body: value });
	const args = [items, arrow(assign(left, noElement(body, s)))];
	if (checks) {
		args.push({ kind: 'array', items: declaredClasses(x, type) });
		if (wrap) args.push(arrow(left));
	}
	return call(x.helper('eachOf'), args);
}
