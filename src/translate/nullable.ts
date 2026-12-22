// Expressions whose type is known but for Null: `Len(v)` of a Variant is a Long, or Null when `v` is.
// Native comparisons treat VBA's Null as False does; everything else must see it.
import type { Expression } from 'vba-interpreter/lang';
import { isVariant, type BoundProgram } from 'vba-interpreter/semantic';

/** Functions of the library that give Null for a Null argument. */
const PASSES_NULL = new Set([
	...['len', 'lenb', 'instr', 'instrb', 'instrrev', 'strcomp'],
	...['year', 'month', 'day', 'hour', 'minute', 'second', 'weekday'],
]);

/** Comparisons JavaScript answers as VBA's conditions do when an operand is Null: false. */
export const FALSE_FOR_NULL = new Set(['=', '<', '<=', '>', '>=']);

/** Whether an expression the translator has a type for may be Null all the same. */
export function mayBeNull(bound: BoundProgram, e: Expression): boolean {
	switch (e.kind) {
		case 'Paren':
			return mayBeNull(bound, e.expression);
		case 'Unary':
			return mayBeNull(bound, e.operand);
		case 'Binary':
			return e.operator !== '&' && (mayBeNull(bound, e.left) || mayBeNull(bound, e.right));
		case 'CallOrIndex': {
			const inv = bound.invocation(e);
			return (
				inv?.kind === 'library' &&
				PASSES_NULL.has(inv.entry.name.toLowerCase()) &&
				inv.site.params.some((p) => !!p?.expression && isVariant(bound.typeOf(p.expression)))
			);
		}
		default:
			return false;
	}
}
