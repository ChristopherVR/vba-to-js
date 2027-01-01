// `interface Log extends Named { write(s: string): void }`: a VBA class module inherits nothing, so
// the module of `Log` has the members of `Named` too, and a class that implements `Log` implements
// `Named` as well, as something may take it as one.
import type * as B from '@babel/types';
import { isActing } from '../acting-types';
import type { ClassPlace, Project } from './files';
import { copyOf, find, id, keyName } from './rewrite';

type Interfaces = ReadonlyMap<string, B.TSInterfaceDeclaration>;

const named = (list: readonly { readonly expression: B.Node }[] | null | undefined): string[] =>
	(list ?? []).flatMap(({ expression: e }) => (e.type === 'Identifier' ? [e.name] : []));

const isModule = (d: B.TSInterfaceDeclaration): boolean => isActing(d.body);

function complete(d: B.TSInterfaceDeclaration, all: Interfaces, done: Set<B.Node>): void {
	if (done.has(d)) return;
	done.add(d);
	const own = new Set(d.body.body.map(keyName));
	for (const name of named(d.extends)) {
		const base = all.get(name);
		if (!base) continue;
		complete(base, all, done);
		for (const m of base.body.body) {
			const key = keyName(m);
			if (key === null || own.has(key)) continue;
			own.add(key);
			// (Comments go with the line that a member is on: these are on none.)
			const copy = copyOf(m);
			for (const n of find(copy, (_): _ is B.Node => true)) n.loc = d.id.loc ?? null;
			d.body.body.push(copy);
		}
	}
}

function interfacesOf(project: Project): Interfaces {
	const all = new Map<string, B.TSInterfaceDeclaration>();
	for (const { program } of project.files)
		for (const d of find(
			program,
			(n): n is B.TSInterfaceDeclaration => n.type === 'TSInterfaceDeclaration',
		))
			all.set(d.id.name, d);
	return all;
}

/** Gives interfaces with methods the members that they inherit. */
export function interfaceBases(project: Project): void {
	const all = interfacesOf(project);
	const isMethodic = (d: B.TSInterfaceDeclaration, depth = 0): boolean =>
		isModule(d) ||
		(depth < 9 &&
			named(d.extends).some((n) => {
				const base = all.get(n);
				return !!base && isMethodic(base, depth + 1);
			}));
	const done = new Set<B.Node>();
	for (const d of all.values()) if (d.extends?.length && isMethodic(d)) complete(d, all, done);
}

/** Gives the classes that implement an interface those that it extends. */
export function implementedBases(project: Project, classes: readonly ClassPlace[]): void {
	const all = interfacesOf(project);
	for (const { node } of classes) {
		const list = [...(node.implements ?? [])];
		const known = new Set(
			list.flatMap((i) => (i.type === 'TSExpressionWithTypeArguments' ? named([i]) : [])),
		);
		// (The list grows as the bases of a base are found.)
		for (const name of known)
			for (const base of named(all.get(name)?.extends)) {
				const d = all.get(base);
				if (!d || known.has(base)) continue;
				known.add(base);
				if (isModule(d))
					list.push({
						type: 'TSExpressionWithTypeArguments',
						expression: id(base),
					} as B.TSExpressionWithTypeArguments);
			}
		if (list.length) node.implements = list;
	}
}
