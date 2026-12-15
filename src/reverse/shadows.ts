import { vbaNameOf } from '../bridge/identifiers';
import { SHADOW_LOCAL } from '../bridge/names';
import type { ProcedureContext } from './context';
import { visitOwn, type FunctionLike } from './function-shape';

/** Restore a shadowed VBA name only while the generated local and the outer
 * binding both exist. A rename or a competing declaration invalidates the hint. */
export function readShadows(proc: ProcedureContext, node: FunctionLike): void {
	if (node.type !== 'FunctionDeclaration' || proc.module.isClass) return;
	const hints = node.body.directives?.filter((d) => d.value.value.startsWith(SHADOW_LOCAL));
	if (!hints?.length) return;
	const locals = new Map<string, string | null>();
	const add = (name: string) => {
		const lower = name.toLowerCase();
		locals.set(lower, locals.has(lower) ? null : name);
	};
	for (const p of node.params) {
		const id = p.type === 'AssignmentPattern' ? p.left : p.type === 'RestElement' ? p.argument : p;
		if (id.type === 'Identifier') add(id.name);
	}
	visitOwn(node.body, (n) => {
		if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier') add(n.id.name);
	});
	for (const d of hints) {
		const parts = d.value.value.slice(SHADOW_LOCAL.length).split(':');
		const [alias, original] = parts;
		if (parts.length !== 2 || !alias || !original || locals.get(alias.toLowerCase()) !== alias)
			continue;
		const key = original.toLowerCase();
		if (
			!proc.module.globals.has(key) ||
			locals.has(key) ||
			proc.qualifiedGlobals.has(key) ||
			proc.shadowNames.has(alias)
		)
			continue;
		const from = vbaNameOf(original);
		const to = vbaNameOf(alias);
		if (
			!from.canonical ||
			!to.canonical ||
			!to.name.startsWith(from.name) ||
			!/^Local(?:[2-9]|[1-9]\d+)?$/.test(to.name.slice(from.name.length))
		)
			continue;
		proc.shadowNames.set(alias, original);
		proc.qualifiedGlobals.add(key);
	}
}
