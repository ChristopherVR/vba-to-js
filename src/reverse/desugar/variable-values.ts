// What a variable gets in the places that store in it: `let n = map.get(k); if (!n) n = new Entry(k);`.
import type * as B from '@babel/types';
import type { Project } from './files';
import { Bindings, type Binding } from './steps/bindings';

/** Gives what is stored in the variable that an expression names; nothing for any other expression. */
export function valuesOf(project: Project): (e: B.Node) => readonly B.Node[] {
	let uses: Map<B.Node, Binding> | null = null;
	const read = (): Map<B.Node, Binding> => {
		const all = new Map<B.Node, Binding>();
		for (const { program } of project.files)
			for (const b of new Bindings(program).all()) for (const u of b.uses) all.set(u.id, b);
		return all;
	};
	return (e) => {
		if (e.type !== 'Identifier') return [];
		const b = (uses ??= read()).get(e);
		if (b?.node.type !== 'VariableDeclarator') return [];
		const stored = b.uses.flatMap(({ write, parent }) =>
			write && parent.type === 'AssignmentExpression' ? [parent.right] : [],
		);
		return b.node.init ? [b.node.init, ...stored] : stored;
	};
}
