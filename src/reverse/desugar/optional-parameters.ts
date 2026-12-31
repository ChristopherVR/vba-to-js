// `parse: (v, path) => ...` of an object that is a `Schema`, where the interface has `path?: string`.
// A call through the interface leaves the argument out, so the method of the class takes that too.
import type * as B from '@babel/types';
import type { ClassPlace, Project } from './files';
import { find, keyName } from './rewrite';

type Interfaces = ReadonlyMap<string, B.TSInterfaceDeclaration>;

/** The parameters that each method of an interface may be called without, with those it extends. */
function optionalOf(name: string, all: Interfaces, out: Map<string, Set<number>>, depth = 0): void {
	const d = all.get(name);
	if (!d || depth > 8) return;
	for (const m of d.body.body) {
		const key = m.type === 'TSMethodSignature' ? keyName(m) : null;
		if (m.type !== 'TSMethodSignature' || key === null) continue;
		const places = out.get(key) ?? new Set<number>();
		m.parameters.forEach((p, i) => {
			if (p.type === 'Identifier' && p.optional) places.add(i);
		});
		out.set(key, places);
	}
	for (const e of d.extends ?? [])
		if (e.expression.type === 'Identifier') optionalOf(e.expression.name, all, out, depth + 1);
}

export function optionalParameters(project: Project, classes: readonly ClassPlace[]): void {
	const all = new Map<string, B.TSInterfaceDeclaration>();
	for (const { program } of project.files)
		for (const d of find(
			program,
			(n): n is B.TSInterfaceDeclaration => n.type === 'TSInterfaceDeclaration',
		))
			all.set(d.id.name, d);
	for (const { node } of classes) {
		const places = new Map<string, Set<number>>();
		for (const i of node.implements ?? [])
			if (i.type === 'TSExpressionWithTypeArguments' && i.expression.type === 'Identifier')
				optionalOf(i.expression.name, all, places);
		if (!places.size) continue;
		for (const m of node.body.body) {
			if (m.type !== 'ClassMethod' || m.kind !== 'method') continue;
			for (const i of places.get(keyName(m) ?? '') ?? []) {
				const p = m.params[i];
				if (p?.type === 'Identifier') p.optional = true;
			}
		}
	}
}
