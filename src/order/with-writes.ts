// `With rec: .Total = 1: End With` writes the variable `rec`, which the binder's usage facts do not
// say: they follow a target to the variable it starts with, and `.Total` starts with none.
import type { BoundProgram, ParamSymbol, VariableSymbol } from 'vba-interpreter/semantic';
import { rootOf } from './left-loops';

type Place = VariableSymbol | ParamSymbol;

const found = new WeakMap<BoundProgram, ReadonlySet<object>>();

/** The variables that hold the record some With block is about: its body may write their fields. */
function withRecords(bound: BoundProgram): ReadonlySet<object> {
	let roots = found.get(bound);
	if (!roots) {
		const all = new Set<object>();
		for (const m of bound.modules)
			for (const p of m.procedures)
				for (const { statement, subjectType } of p.withBlocks) {
					const root = subjectType.kind === 'udt' && rootOf(bound, statement.object);
					if (root) all.add(root);
				}
		roots = all;
		found.set(bound, roots);
	}
	return roots;
}

/** Whether something may write the variable, one of its elements or one of its fields. */
export function isWritten(bound: BoundProgram, place: Place): boolean {
	return place.usage.written || withRecords(bound).has(place);
}
