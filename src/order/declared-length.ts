// `Len(place)` and `LenB(place)`: Excel answers the size of the declared type, an Integer, for a
// variable, element or field of a scalar type other than String, in parentheses or not. It reads
// nothing: an index is not evaluated.
import type { Expression } from 'vba-interpreter/lang';
import type { BoundProgram } from 'vba-interpreter/semantic';

const PLACES: ReadonlySet<string> = new Set(['variable', 'param', 'udtField']);

/** The VT whose size `name(argument)` gives, if it is one of these. */
export function declaredLengthVt(
	bound: BoundProgram,
	name: string,
	argument: Expression | null | undefined,
): number | undefined {
	if (name !== 'Len' && name !== 'LenB') return undefined;
	let e = argument;
	while (e?.kind === 'Paren') e = e.expression;
	if (!e || !isPlace(bound, e)) return undefined;
	const type = bound.typeOf(e);
	return type.kind === 'scalar' && type.vt !== 8 ? type.vt : undefined;
}

function isPlace(bound: BoundProgram, e: Expression): boolean {
	if (e.kind === 'CallOrIndex') return bound.invocation(e)?.kind === 'index';
	if (e.kind !== 'Name' && e.kind !== 'MemberAccess') return false;
	return PLACES.has(bound.binding(e)?.kind ?? '');
}
