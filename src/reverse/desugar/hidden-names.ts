// `const size = 2` in a block, in a function that also uses the `size` of its file: a variable of VBA
// belongs to the whole procedure, so it would hide the other one everywhere. Where a procedure uses
// both, the local gets a name of its own.
import type * as B from '@babel/types';
import type { Project } from './files';
import { find, isFunction, rewrite } from './rewrite';
import { Bindings, type Binding } from './steps/bindings';

export function hiddenNames(project: Project): void {
	for (const { program } of project.files) {
		const all = new Bindings(program);
		const outermost = outermostOf(program);
		const names = new Map<Binding, string>();
		for (const b of all.all()) {
			const hides = b.fn && /^(?:variable|parameter|function)$/.test(b.kind) && all.top.get(b.name);
			if (!b.fn || !hides || hides === b) continue;
			const procedure = outermost.get(b.fn);
			if (hides.uses.some((u) => procedure && u.fns.at(-1) === procedure))
				names.set(b, project.names.fresh(b.name));
		}
		if (!names.size) continue;
		rewrite(program, (n) => {
			if (n.type === 'ObjectProperty' && n.shorthand) {
				const value = n.value.type === 'AssignmentPattern' ? n.value.left : n.value;
				const b = all.of(value);
				if (b && names.has(b)) Object.assign(n, { shorthand: false, key: { ...n.key } });
			}
			const b = n.type === 'Identifier' ? all.of(n) : undefined;
			const name = b && names.get(b);
			if (name) (n as B.Identifier).name = name;
		});
	}
}

/** The function of the module, or the method of a class, that each function is in. */
function outermostOf(program: B.Program): Map<B.Node, B.Node> {
	const out = new Map<B.Node, B.Node>();
	for (const f of find(program, isFunction)) {
		if (out.has(f)) continue;
		for (const inner of find(f, isFunction)) if (!out.has(inner)) out.set(inner, f);
		out.set(f, f);
	}
	return out;
}
