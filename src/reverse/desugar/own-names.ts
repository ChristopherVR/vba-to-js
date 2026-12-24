// `constructor(sides) { this.sides = sides; }` with a private field: VBA finds `sides` in the
// parameter, and `Me.sides` reaches only Public members. The parameter or local gets another name.
import type * as B from '@babel/types';
import type { ClassPlace, Project } from './files';
import { find, id, isFunction, keyName, rewrite } from './rewrite';

const lower = (s: string): string => s.toLowerCase();

const isIdentifier = (n: B.Node): n is B.Identifier => n.type === 'Identifier';

const isHidden = (m: B.Node): boolean =>
	['private', 'protected'].includes((m as { accessibility?: string }).accessibility ?? '');

export function ownNames(project: Project, { node }: ClassPlace): void {
	const hidden = new Set(
		node.body.body.filter(isHidden).flatMap((m) => {
			const name = keyName(m);
			return name === null ? [] : [lower(name)];
		}),
	);
	// `constructor(private sides)` declares the field, and its writer renames the parameter.
	for (const p of node.body.body.flatMap((m) => (m.type === 'ClassMethod' ? m.params : []))) {
		if (p.type !== 'TSParameterProperty' || !isHidden(p)) continue;
		const own = p.parameter.type === 'AssignmentPattern' ? p.parameter.left : p.parameter;
		if (isIdentifier(own)) hidden.add(lower(own.name));
	}
	for (const m of node.body.body)
		if (m.type === 'ClassMethod' && hidden.size) renameIn(project, m, hidden);
}

function renameIn(project: Project, m: B.ClassMethod, hidden: ReadonlySet<string>): void {
	const names = new Map<string, string>();
	const used = new Set(
		find(m.body, (n): n is B.MemberExpression => n.type === 'MemberExpression').flatMap((n) =>
			n.object.type === 'ThisExpression' && isIdentifier(n.property) && !n.computed
				? [lower(n.property.name)]
				: [],
		),
	);
	const declare = (p: B.Node | null | undefined): void => {
		if (!p || p.type === 'TSParameterProperty') return;
		const target =
			p.type === 'AssignmentPattern' ? p.left : p.type === 'RestElement' ? p.argument : p;
		if (!isIdentifier(target)) return;
		const key = lower(target.name);
		if (hidden.has(key) && used.has(key) && !names.has(target.name))
			names.set(target.name, project.names.fresh(`${target.name}Value`));
	};
	rewrite({ type: 'File', m } as unknown as B.Node, (n) => {
		if (isFunction(n)) n.params.forEach(declare);
		else if (n.type === 'VariableDeclarator') declare(n.id);
	});
	if (!names.size) return;
	rewrite(m, (n, parent, key) => {
		if (n.type === 'ObjectProperty' && n.shorthand) n.shorthand = false;
		if (n.type !== 'Identifier') return;
		const named =
			(key === 'property' || key === 'key') && !(parent as { computed?: boolean }).computed;
		const to = named ? undefined : names.get(n.name);
		if (to !== undefined) return { ...n, ...id(to) } as B.Identifier;
	});
}
