// The ParamArrays a procedure uses as a VBA array. A rest parameter is a plain JavaScript array,
// which is enough to index it, to ask for its bounds and to walk it. As a value (`w = args`,
// `Other args`, `IsArray(args)`) it has to be the array VBA has: one that knows its type and is
// copied when it is assigned.
import type { Expression, Statement } from 'vba-interpreter/lang';
import { forEachChild } from 'vba-interpreter/lang';
import { forEachStatement, type BoundProgram, type ParamSymbol } from 'vba-interpreter/semantic';

export function restsUsedAsValues(bound: BoundProgram): Set<ParamSymbol> {
	const found = new Set<ParamSymbol>();
	for (const proc of bound.procedures()) {
		if (!proc.params.some((p) => p.paramArray)) continue;
		const plain = new Set<Expression>();
		const visit = (e: Expression): void => {
			if (e.kind === 'CallOrIndex') {
				plain.add(e.target);
				const inv = bound.invocation(e);
				const array = e.args[0]?.value;
				if (array && inv?.kind === 'library' && /^[LU]Bound$/i.test(inv.entry.name))
					plain.add(array);
			}
			const b = e.kind === 'Name' && !plain.has(e) ? bound.binding(e) : undefined;
			if (b?.kind === 'param' && b.symbol.paramArray) found.add(b.symbol);
			forEachChild(e, visit as never);
		};
		forEachStatement(proc.declaration.body, (s: Statement) => {
			if (s.kind === 'ForEach') plain.add(s.collection);
			forEachChild(s, visit as never);
		});
	}
	return found;
}
