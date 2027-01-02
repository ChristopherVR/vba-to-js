// A class of a function that is a value somewhere, as modules in a function give theirs out:
//
//   const shop = (() => { class Cart { ... } return { Cart, open: () => new Cart() }; })();
//
// A class of the file can have an object that stands for it (class-objects.ts), so this one becomes
// one, before that is asked. One that uses variables of the function around it stays.
import type * as B from '@babel/types';
import type { ClassOrigin } from './class-origin';
import { isNamed } from './class-values';
import { ownKeys, rename } from './class-wrappers';
import { declared, type Project } from './files';
import { find, rewrite } from './rewrite';
import { Bindings, type Binding } from './steps/bindings';

const isClass = (b: Binding): b is Binding & { node: B.ClassDeclaration } =>
	b.node.type === 'ClassDeclaration';

export function shownClasses(project: Project): void {
	const taken = new Map<string, number>();
	const count = (name: string): void => void taken.set(name, (taken.get(name) ?? 0) + 1);
	const files = project.files.map((file) => ({ file, all: [...new Bindings(file.program).all()] }));
	for (const { all } of files) for (const b of all) if (!b.fn || isClass(b)) count(b.name);
	for (const { file, all } of files) {
		const local = all.filter((b) => isClass(b) && b.fn);
		const shown = new Set<B.Node>();
		for (const b of local) for (const n of needed(b, all, local) ?? []) shown.add(n);
		if (!shown.size) continue;
		for (const b of local)
			if (shown.has(b.node) && (taken.get(b.name) ?? 0) > 1) {
				((b.node as B.ClassDeclaration).body as ClassOrigin).named ??= b.name;
				rename(b, project.names.fresh(b.name));
			}
		ownKeys(file.program);
		file.program.body = file.program.body.flatMap((s) => {
			const out: B.Statement[] = [];
			rewrite(s, (n) => {
				if (!shown.has(n) || n === declared(s)) return undefined;
				project.note(
					file,
					n,
					'VBA has no local classes or enums: this one is declared by the module',
				);
				out.push({ ...n } as B.Statement);
				return { type: 'EmptyStatement' } as B.EmptyStatement;
			});
			return [...out, s];
		});
	}
}

/** The class with the local ones it uses, if it is a value and all can stand in the module. */
function needed(
	b: Binding,
	all: readonly Binding[],
	local: readonly Binding[],
): ReadonlySet<B.Node> | null {
	if (!b.uses.some(({ id, parent }) => isShown(id, parent))) return null;
	const out = new Set<B.Node>([b.node]);
	for (const c of out) {
		const inside = new Set<B.Node>(find(c, (_): _ is B.Node => true));
		for (const other of all) {
			if (!other.fn || other.node === c || inside.has(other.node)) continue;
			if (!other.uses.some((u) => inside.has(u.id))) continue;
			if (!local.includes(other)) return null;
			out.add(other.node);
		}
	}
	return out;
}

function isShown(id: B.Identifier, parent: B.Node): boolean {
	const key = Object.entries(parent).find(
		([, v]) => v === id || (Array.isArray(v) && v.includes(id)),
	);
	return !!key && key[0] !== 'object' && !isNamed(parent, key[0]);
}
