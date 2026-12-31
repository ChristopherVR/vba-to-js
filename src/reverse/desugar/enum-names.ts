// Members of an enum that Excel refuses although other things may be called so: `Kind.Name`,
// `Level.Mid`. They get another name; the text that `Level[2]` gives stays, as it is made before.
import type * as B from '@babel/types';
import { isRefusedMember } from '../../bridge/vba-names';
import type { Project } from './files';
import { find, id, rewrite } from './rewrite';

const isEnum = (n: B.Node): n is B.TSEnumDeclaration => n.type === 'TSEnumDeclaration';

/** The enum `e` names: `Kind`, or `Kind` of a namespace. */
const nameOf = (e: B.Node): string =>
	e.type === 'Identifier'
		? e.name
		: e.type === 'MemberExpression' && !e.computed && e.property.type === 'Identifier'
			? e.property.name
			: '';

export function enumNames(project: Project): void {
	/** The new names, by enum. */
	const renamed = new Map<string, Map<string, string>>();
	for (const { program } of project.files)
		for (const e of find(program, isEnum)) {
			// (A member with a text is a constant of its own, `Kind_Name`.)
			if (e.members.some((m) => m.initializer?.type === 'StringLiteral')) continue;
			const given = new Map<string, string>();
			for (const m of e.members) {
				const name = m.id.type === 'Identifier' ? m.id.name : m.id.value;
				if (!isRefusedMember(name)) continue;
				given.set(name, project.names.fresh(`${name}Value`));
				m.id = id(given.get(name) as string);
			}
			if (!given.size) continue;
			renamed.set(e.id.name, given);
			// `Both = Name | Mid`
			rewrite(e, (n, parent, key) => {
				if (n.type !== 'Identifier' || n === e.id || !given.has(n.name)) return;
				if (parent?.type === 'MemberExpression' && key === 'property') return;
				n.name = given.get(n.name) as string;
			});
		}
	if (!renamed.size) return;
	for (const { program } of project.files)
		rewrite(program, (n) => {
			if (n.type !== 'MemberExpression' || n.computed || n.property.type !== 'Identifier') return;
			const name = renamed.get(nameOf(n.object))?.get(n.property.name);
			if (name) n.property = Object.assign(id(name), { loc: n.property.loc });
		});
}
