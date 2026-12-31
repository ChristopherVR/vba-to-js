// `#count` is a Private member with an ordinary name. One that is used on another object of the
// class (`other.#count`) is Public, as VBA hides a Private member from other objects.
import type * as B from '@babel/types';
import type { ClassPlace, Project } from './files';
import { find, id, keyName, rewrite } from './rewrite';

const isPrivateUse = (n: B.Node): n is B.MemberExpression =>
	/^(?:Optional)?MemberExpression$/.test(n.type) &&
	(n as B.MemberExpression).property.type === 'PrivateName';

export function privateNames(project: Project, { file, node, name }: ClassPlace): void {
	const members = node.body.body;
	const taken = new Set(members.flatMap((m) => (isPrivate(m) ? [] : [lower(keyName(m))])));
	const names = new Map<string, string>();
	for (const m of members) {
		const own = isPrivate(m) ? keyName(m) : null;
		if (own === null || names.has(own)) continue;
		names.set(own, taken.has(lower(own)) ? project.names.fresh(`${own}Value`) : own);
	}
	if (!names.size) return;
	const shared = new Set(
		find(node, isPrivateUse).flatMap((n) =>
			n.object.type === 'ThisExpression' ? [] : [(n.property as B.PrivateName).id.name],
		),
	);
	node.body.body = members.map((m) => {
		const own = isPrivate(m) ? keyName(m) : null;
		if (own === null) return m;
		project.note(
			file,
			m,
			shared.has(own)
				? `#${own} is a Public member: another object of the class uses it, which VBA keeps from a Private one`
				: `#${own} is a Private member`,
		);
		return {
			...m,
			type: m.type === 'ClassPrivateProperty' ? 'ClassProperty' : 'ClassMethod',
			key: id(names.get(own) ?? own),
			accessibility: shared.has(own) ? 'public' : 'private',
			unlisted: true,
		} as Unlisted;
	});
	rewrite(node, (n) => {
		if (isPrivateUse(n)) {
			const { property } = n as B.MemberExpression;
			const own = (property as B.PrivateName).id.name;
			(n as B.MemberExpression).property = id(names.get(own) ?? own);
		} else if (n.type === 'BinaryExpression' && n.left.type === 'PrivateName')
			// `#x in other`: only an object of the class has it.
			return { ...n, left: n.right, operator: 'instanceof', right: id(name) } as B.BinaryExpression;
	});
}

/** A field that was `#count`: neither JSON nor console.log shows it. */
export type Unlisted = B.ClassProperty & { unlisted?: true };

const isPrivate = (m: B.Node): boolean =>
	m.type === 'ClassPrivateProperty' || m.type === 'ClassPrivateMethod';

const lower = (s: string | null): string => (s ?? '').toLowerCase();
