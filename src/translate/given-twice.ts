// `Move n, n`, where `Move a, b` sets `a` and then reads `b`: both are the variable `n`, so `b` has
// the new value. A parameter that is only read is a plain value otherwise.
import type { BoundProgram, ParamSymbol } from 'vba-interpreter/semantic';
import { isWritten } from '../order/with-writes';
import { calls, overlap, shared, type Place } from './run-facts';

interface Given {
	readonly param: ParamSymbol;
	readonly place: Place;
}

/** An array or a record is a shared object, which shows a change without a reference. */
const isShared = ({ type }: ParamSymbol): boolean => type.kind === 'array' || type.kind === 'udt';

/** The parameters some call gives a variable, a field or an element that it gives another too,
 * where the procedure may set one of the two. */
export function givenTwice(bound: BoundProgram): ReadonlySet<ParamSymbol> {
	const out = new Set<ParamSymbol>();
	for (const proc of bound.procedures())
		for (const { site, callee } of calls(bound, proc.declaration.body)) {
			const given: Given[] = [];
			site.params.forEach((arg, i) => {
				const param = callee.params[i];
				if (!param || param.passing !== 'ByRef' || param.paramArray) return;
				const place = arg?.passing === 'ref' && shared(bound, arg.expression, () => true);
				if (!place) return;
				for (const other of given)
					if (overlap(other.place, place) && [param, other.param].some((p) => isWritten(bound, p)))
						for (const p of [param, other.param]) if (!isShared(p)) out.add(p);
				given.push({ param, place });
			});
		}
	return out;
}
