// Fields of one name are one place for the cells, since a value of any type can be asked for one. A
// private field is a place of its own: only its class can name it, and there it is one of `this`.
import type * as B from '@babel/types';
import type { Project } from '../files';
import { find, isFunction, rewrite } from '../rewrite';

const isClass = (n: B.Node): n is B.ClassDeclaration | B.ClassExpression =>
	n.type === 'ClassDeclaration' || n.type === 'ClassExpression';

const isMember = (n: B.Node): n is B.MemberExpression | B.OptionalMemberExpression =>
	n.type === 'MemberExpression' || n.type === 'OptionalMemberExpression';

const named = (n: B.Node | null | undefined): string | null =>
	n?.type === 'Identifier' ? n.name : n?.type === 'PrivateName' ? `#${n.id.name}` : null;

/** The name that a class keeps to itself: of a field, a method or a parameter that is a field. */
function declaredBy(m: B.Node): B.Node[] {
	if (m.type === 'ClassPrivateProperty' || m.type === 'ClassPrivateMethod') return [m.key];
	if (m.type !== 'ClassProperty' && m.type !== 'ClassMethod') return [];
	const fields =
		m.type === 'ClassMethod' && m.kind === 'constructor'
			? m.params.flatMap((p) => {
					if (p.type !== 'TSParameterProperty' || p.accessibility !== 'private') return [];
					return [p.parameter.type === 'AssignmentPattern' ? p.parameter.left : p.parameter];
				})
			: [];
	return m.accessibility === 'private' && !m.computed && !m.static ? [...fields, m.key] : fields;
}

/** The identifiers that name a private field, and the name of its place. */
export function privateFields(project: Project): Map<B.Node, string> {
	const out = new Map<B.Node, string>();
	// `box['count']` reaches one from outside.
	const open = new Set(
		project.files.flatMap(({ program }) =>
			find(program, isMember).map((m) =>
				m.computed && m.property.type === 'StringLiteral' ? m.property.value : '',
			),
		),
	);
	let count = 0;
	for (const { program } of project.files)
		for (const c of find(program, isClass)) {
			const own = new Map<string, B.Node[]>();
			for (const key of c.body.body.flatMap(declaredBy)) {
				const name = named(key);
				if (name && !open.has(name)) own.set(name, [...(own.get(name) ?? []), key]);
			}
			if (!own.size) continue;
			const onThis = new Set<B.Node>();
			for (const m of c.body.body)
				rewrite({ type: 'File', body: [m] } as unknown as B.Node, (n) => {
					// (Another function, or another class, has a `this` of its own.)
					if (n !== m && (isClass(n) || (isFunction(n) && n.type !== 'ArrowFunctionExpression')))
						return false;
					if (isMember(n) && !n.computed && n.object.type === 'ThisExpression')
						onThis.add(n.property);
					return undefined;
				});
			for (const m of find(c, isMember)) {
				const name = m.computed ? null : named(m.property);
				if (!name || !own.has(name)) continue;
				if (onThis.has(m.property)) own.get(name)?.push(m.property);
				else own.delete(name);
			}
			for (const p of find(c, (n): n is B.ObjectPattern => n.type === 'ObjectPattern'))
				for (const x of p.properties)
					if (x.type === 'ObjectProperty') own.delete(named(x.key) ?? '');
			count++;
			for (const [name, nodes] of own) for (const n of nodes) out.set(n, `${count}.${name}`);
		}
	return out;
}
