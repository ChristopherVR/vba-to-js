import { forEachStatement, type StaticType } from 'vba-interpreter/semantic';
import { id, member, type Expr } from '../ts/ast';
import type { ProcedureContext } from './context';
import { autoInstance } from './locals';

function holdsObject(type: StaticType): boolean {
	return (
		type.kind === 'object' ||
		type.kind === 'variant' ||
		(type.kind === 'array' && holdsObject(type.element))
	);
}

/** Hold each storage location once. As New cells are inspected without reading
 * their lazy getter. Shared ByRef parameters remain owned by the caller. */
export function objectSlots(proc: ProcedureContext): Expr[] | undefined {
	const facts = proc.ctx.facts;
	if (!facts.terminators) return;
	const bp = proc.procedure;
	const slots: Expr[] = [];
	for (const local of bp.locals) {
		if (local.scope !== 'local' || local.implicit || !holdsObject(local.type)) continue;
		proc.hoisted.add(local);
		const name = id(proc.localName(local));
		slots.push(facts.cells.has(local) && !autoInstance(local) ? member(name, 'value') : name);
	}
	let needed =
		facts.formTerminators ||
		!!slots.length ||
		!!(bp.returnType && holdsObject(bp.returnType)) ||
		[...bp.facts.callees].some((callee) => callee.returnType && holdsObject(callee.returnType));
	if (!needed)
		forEachStatement(bp.declaration.body, (s) => {
			if (s.kind === 'With') needed = true;
		});
	return needed ? slots : undefined;
}
