// The ByRef parameters some call gives a place declared As New (a variable, element or field), or a
// parameter that may stand for one. Such a place gets its object when it is read, so a procedure
// that never reads the parameter never makes it: these parameters travel as references, also where
// a copy of the value would do otherwise.
import { forEachChild, type Argument, type Expression } from 'vba-interpreter/lang';
import type { BoundProcedure, BoundProgram, ParamSymbol } from 'vba-interpreter/semantic';

type AnyNode = Parameters<typeof forEachChild>[0];

const takesPlace = (p: ParamSymbol): boolean =>
	p.passing === 'ByRef' && (p.type.kind === 'object' || p.type.kind === 'variant');

/** What an argument names, when that may be a place without its object: true, or a parameter. */
function placeOf(bound: BoundProgram, e: Expression): ParamSymbol | boolean {
	const element = e.kind === 'CallOrIndex' && bound.invocation(e)?.kind === 'index';
	const b = bound.binding(element ? e.target : e);
	if (b?.kind === 'param' && element) return b.symbol.paramArray;
	if (b?.kind === 'param') return takesPlace(b.symbol) ? b.symbol : false;
	if (b?.kind === 'variable' || b?.kind === 'implicit') return b.symbol.isNew === true;
	return b?.kind === 'udtField' && b.field.isNew === true;
}

export function lazyParams(
	bound: BoundProgram,
	procs: readonly BoundProcedure[],
): Set<ParamSymbol> {
	const found = new Set<ParamSymbol>();
	const passedOn = new Map<ParamSymbol, ParamSymbol[]>();
	const members = procs.filter((p) => p.module.hasMe).flatMap((p) => p.params.filter(takesPlace));
	const add = (p: ParamSymbol): void => {
		if (found.has(p)) return;
		found.add(p);
		for (const q of passedOn.get(p) ?? []) add(q);
	};
	const given = (e: Expression | null | undefined, params: readonly ParamSymbol[]): void => {
		if (!e || params.length === 0) return;
		const place = placeOf(bound, e);
		if (place === true || (place && found.has(place))) params.forEach(add);
		else if (place) passedOn.set(place, [...(passedOn.get(place) ?? []), ...params]);
	};
	const visit = (node: AnyNode): void => {
		const inv = bound.invocation(node as never);
		if (inv?.kind === 'call') {
			for (const proc of [inv.group.method, inv.group.get, inv.group.let, inv.group.set])
				proc?.params.forEach((p, i) =>
					given(inv.site.params[i]?.expression, takesPlace(p) ? [p] : []),
				);
		} else if (inv?.kind === 'member' || node.kind === 'RaiseEvent') {
			// A late-bound call may reach any member, an event any handler.
			for (const a of (node as { readonly args?: readonly Argument[] }).args ?? [])
				given(a.value, members);
		}
	};
	const stack: AnyNode[] = procs.flatMap((p) => [...p.declaration.body]);
	while (stack.length > 0) {
		const node = stack.pop() as AnyNode;
		visit(node);
		forEachChild(node, (c) => stack.push(c));
	}
	return found;
}
