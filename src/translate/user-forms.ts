// The collection `UserForms`: a name the project does not declare, in a project with form modules.
import { forEachChild } from 'vba-interpreter/lang';
import type { Expression } from 'vba-interpreter/lang';
import { forEachStatement, type Binding, type BoundProgram } from 'vba-interpreter/semantic';

export const isUserForms = (b: Binding | null | undefined): boolean =>
	(b?.kind === 'hostGlobal' || b?.kind === 'dynamic') && b.name.toLowerCase() === 'userforms';

/** Whether some procedure uses the collection. */
export function listsForms(bound: BoundProgram): boolean {
	if (!bound.modules.some((m) => m.kind === 'form')) return false;
	let found = false;
	const visit = (e: Expression): void => {
		if (e.kind === 'Name' && isUserForms(bound.binding(e))) found = true;
		else if (!found) forEachChild(e, visit as never);
	};
	for (const p of bound.procedures())
		forEachStatement(p.declaration.body, (s) => forEachChild(s, visit as never));
	return found;
}
