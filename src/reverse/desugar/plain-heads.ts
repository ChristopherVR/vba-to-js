// The heads of functions and catch clauses in their plain forms: `describe(this: Shape)` has no such
// argument (the annotation only tells TypeScript what `this` is), and `catch ({ message }) { ... }`
// is `catch (e) { const { message } = e; ... }`, also where the program has no error objects. A rest
// parameter that is taken apart (`(...[a, b = 1]: [A, B?])`) is parameters of their own.
import type * as B from '@babel/types';
import { annotationOf } from './annotations';
import type { Project } from './files';
import { copyOf, find, id, rewrite, typed, type Made } from './rewrite';

const isThis = (p: B.Node): boolean => p.type === 'Identifier' && p.name === 'this';

const isCatch = (n: B.Node): n is B.CatchClause => n.type === 'CatchClause';

export function plainHeads(project: Project): void {
	for (const { program } of project.files)
		rewrite(program, (n) => {
			const { params, parameters } = n as { params?: unknown; parameters?: unknown };
			for (const list of [params, parameters])
				if (Array.isArray(list)) {
					if (list[0] && isThis(list[0] as B.Node)) list.shift();
					const rest = list.at(-1) as B.Node | undefined;
					if (rest?.type === 'RestElement' && rest.argument.type === 'ArrayPattern')
						list.splice(-1, 1, ...takenApart(project, rest, rest.argument));
				}
		});
}

/** `...[a, b = 1]: [A, B?]` is `a: A, b: B = 1`. */
function takenApart(project: Project, rest: B.RestElement, p: B.ArrayPattern): B.Node[] {
	const said = annotationOf(rest) ?? annotationOf(p);
	const isNamed = said?.type === 'TSTypeReference' && said.typeName.type === 'Identifier';
	const all = (isNamed && project.aliasNamed((said.typeName as B.Identifier).name)) || said;
	const types = all?.type === 'TSTupleType' ? all.elementTypes : null;
	return p.elements.map((e, i): B.Node => {
		const own = e ?? id(project.names.fresh('unused'));
		const given = types?.[i] ?? (all?.type === 'TSArrayType' ? all.elementType : null);
		if (own.type === 'RestElement' || !given) return own;
		const named = given.type === 'TSNamedTupleMember' ? given : null;
		const type = named
			? named.elementType
			: given.type === 'TSOptionalType'
				? given.typeAnnotation
				: (given as B.TSType);
		const to = own.type === 'AssignmentPattern' ? own.left : own;
		if (!/^(?:Identifier|ObjectPattern|ArrayPattern)$/.test(to.type)) return own;
		const target = to as B.Identifier;
		target.typeAnnotation ??= typed(copyOf(type));
		const isOptional = !types || named?.optional || given.type === 'TSOptionalType';
		if (own === target && target.type === 'Identifier' && isOptional) target.optional = true;
		return own;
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
