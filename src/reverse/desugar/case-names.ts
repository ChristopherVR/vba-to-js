// VBA does not tell `KEY` from `key`. A local whose name differs from one of the module's own only by
// case hides it, so where code uses both, the local gets a name of its own.
import type * as B from '@babel/types';
import { locals } from './async-names';
import { declared, type Project } from './files';
import { find, isFunction, rewrite } from './rewrite';

export function caseNames(project: Project): void {
	for (const { program } of project.files) {
		const top = new Map<string, string>();
		for (const s of program.body) {
			const d = declared(s);
			if (d.type === 'FunctionDeclaration' && d.id) top.set(d.id.name.toLowerCase(), d.id.name);
			if (d.type !== 'VariableDeclaration') continue;
			for (const { id } of d.declarations)
				if (id.type === 'Identifier') top.set(id.name.toLowerCase(), id.name);
		}
		const names = new Map<string, string>();
		for (const s of program.body)
			for (const f of find(s, isFunction)) {
				const hiding = [...new Set(locals(f))].filter((name) => {
					const own = top.get(name.toLowerCase());
					return own !== undefined && own !== name && !names.has(name);
				});
				if (!hiding.length) continue;
				// The procedure as a whole: what is inside it shares its variables.
				const used = new Set<string>();
				const wrapped = { type: 'File', body: [s] } as unknown as B.Node;
				rewrite(wrapped, (n, _parent, key) => {
					// A function's own name is not a use of it, and the writers keep a local from taking it.
					if (n.type === 'Identifier' && key !== 'id') used.add(n.name);
				});
				for (const name of hiding)
					if (used.has(top.get(name.toLowerCase()) ?? ''))
						names.set(name, project.names.fresh(name));
			}
		if (names.size) rename(program, names);
	}
}

function rename(program: B.Program, names: ReadonlyMap<string, string>): void {
	rewrite(program, (n, parent, key) => {
		if (n.type === 'ObjectProperty' && n.shorthand && n.value.type === 'Identifier')
			n.shorthand = !names.has(n.value.name);
		if (n.type !== 'Identifier') return;
		const { computed } = (parent ?? {}) as { computed?: boolean };
		if ((key === 'property' || key === 'key') && !computed) return;
		n.name = names.get(n.name) ?? n.name;
	});
}
