// `sg = g`, `sg` a Single and `g` declared a Double: Excel stores the narrowed number and raises
// error 6 after it, so past the range of a Single the variable is left with an infinite number. A
// Variant or a String is converted first and leaves the variable as it was.
import type { Expression } from 'vba-interpreter/lang';
import type { Binding, BoundProgram, StaticType } from 'vba-interpreter/semantic';
import { isInert } from './runs-code';

/** What the number stored is computed from. */
export type SingleSource =
	| { readonly value: Expression }
	| { readonly op: '+' | '-' | '*'; readonly left: Expression; readonly right: Expression };

const NUMBERS = new Set([2, 3, 4, 5, 17]);
const vtOf = (type: StaticType): number =>
	type.kind === 'scalar' && type.enumName === null ? type.vt : -1;

/** Whether `b` names a variable, a function's result or a field, and no member of an object. */
export const isStorage = (b: Binding | undefined): boolean =>
	b?.kind === 'variable' || b?.kind === 'param' || b?.kind === 'udtField' || b?.kind === 'result';

/** How `source`, stored in a Single, overflows after the store, or null. */
export function singleSource(bound: BoundProgram, source: Expression): SingleSource | null {
	let e = source;
	while (e.kind === 'Paren') e = e.expression;
	const vt = vtOf(bound.typeOf(e));
	if (vt === 5) return fitsLiteral(e) ? null : { value: e };
	if (vt !== 4) return null;
	if (e.kind === 'CallOrIndex') {
		const inv = bound.invocation(e);
		const given = inv?.kind === 'library' && inv.entry.name === 'CSng' ? e.args[0]?.value : null;
		return given && vtOf(bound.typeOf(given)) === 5 ? { value: given } : null;
	}
	if (e.kind !== 'Binary') return null;
	const { operator: op, left, right } = e;
	if (op !== '+' && op !== '-' && op !== '*') return null;
	const numbers = [left, right].every(
		(x) => isInert(bound, x) && NUMBERS.has(vtOf(bound.typeOf(x))),
	);
	return numbers ? { op, left, right } : null;
}

/** A literal in the range of a Single overflows nothing. */
function fitsLiteral(e: Expression): boolean {
	const x = e.kind === 'Unary' && e.operator === '-' ? e.operand : e;
	return x.kind === 'NumberLiteral' && Number.isFinite(Math.fround(x.value));
}

/**
 * Whether the number an overflow leaves in the place `b` names can be read afterwards: a local
 * variable only by a procedure that goes on after the error.
 */
export function seenAfter(bound: BoundProgram, b: Binding | undefined, traps: boolean): boolean {
	if (b?.kind === 'result') return traps;
	const own =
		(b?.kind === 'variable' && b.symbol.scope === 'local') ||
		(b?.kind === 'param' && b.symbol.passing === 'ByVal');
	return own ? traps : trapsErrors(bound);
}

const known = new WeakMap<BoundProgram, boolean>();

/** Whether some procedure goes on after an error. */
function trapsErrors(bound: BoundProgram): boolean {
	let traps = known.get(bound);
	if (traps === undefined) {
		traps = bound.modules.some((m) => m.procedures.some((p) => p.facts.hasOnError));
		known.set(bound, traps);
	}
	return traps;
}
