// The heads of functions and catch clauses in their plain forms: `describe(this: Shape)` has no such
// argument (the annotation only tells TypeScript what `this` is), and `catch ({ message }) { ... }`
// is `catch (e) { const { message } = e; ... }`, also where the program has no error objects.
import type * as B from '@babel/types';
import type { Project } from './files';
import { find, id, rewrite, type Made } from './rewrite';

const isThis = (p: B.Node): boolean => p.type === 'Identifier' && p.name === 'this';

const isCatch = (n: B.Node): n is B.CatchClause => n.type === 'CatchClause';

export function plainHeads(project: Project): void {
	for (const { program } of project.files)
		rewrite(program, (n) => {
			const { params, parameters } = n as { params?: unknown; parameters?: unknown };
			for (const list of [params, parameters])
				if (Array.isArray(list) && list[0] && isThis(list[0] as B.Node)) list.shift();
		});
}

export function plainCatches(project: Project): void {
	for (const { program } of project.files)
		for (const c of find(program, isCatch)) plainCatch(project, c);
}

function plainCatch(project: Project, c: B.CatchClause): void {
	const { param } = c;
	if (param?.type !== 'ObjectPattern' && param?.type !== 'ArrayPattern') return;
	const name = project.names.fresh('caught');
	const { typeAnnotation } = param;
	param.typeAnnotation = null;
	c.param = { ...id(name), ...(typeAnnotation && { typeAnnotation }) };
	const d = { type: 'VariableDeclarator', id: param, init: id(name) } as B.VariableDeclarator;
	c.body.body.unshift({
		type: 'VariableDeclaration',
		kind: 'const',
		declarations: [d],
		from: param.loc,
	} as Made & B.VariableDeclaration);
}
