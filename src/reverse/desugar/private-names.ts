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

/**
 * A `private` or `protected` member that the class uses on another object (`this.x === other.x`) is
 * Public: VBA keeps a Private one from every object but its own.
 */
export function sharedMembers({ node }: ClassPlace): void {
	const used = new Set<string>();
	find(node, (n): n is B.Node => {
		if (/^(?:Optional)?MemberExpression$/.test(n.type)) {
			const { object, property, computed } = n as B.MemberExpression;
			// (`console.log` is no use of a private `log`.)
			const isLibrary = object.type === 'Identifier' && LIBRARY.test(object.name);
			const isOther = object.type !== 'ThisExpression' && !isLibrary;
			if (isOther && !computed && property.type === 'Identifier') used.add(property.name);
		}
		if (n.type === 'ObjectPattern')
			for (const p of n.properties)
				if (p.type === 'ObjectProperty' && p.key.type === 'Identifier') used.add(p.key.name);
		return false;
	});
	const open = (m: { accessibility?: string | null }, name: string | null): void => {
		if (/^pr/.test(m.accessibility ?? '') && name !== null && used.has(name))
			m.accessibility = 'public';
	};
	for (const m of node.body.body) {
		if (m.type === 'ClassProperty' || m.type === 'ClassMethod') open(m, keyName(m));
		if (m.type !== 'ClassMethod' || m.kind !== 'constructor') continue;
		for (const p of m.params)
			if (p.type === 'TSParameterProperty') {
				const at = p.parameter.type === 'AssignmentPattern' ? p.parameter.left : p.parameter;
				open(p, at.type === 'Identifier' ? at.name : null);
			}
	}
}

const LIBRARY = /^(?:console|Math|JSON|Object|Array|Number|String|Date|Promise|Symbol|Reflect)$/;

/** A field that was `#count`: neither JSON nor console.log shows it. */
export type Unlisted = B.ClassProperty & {
	unlisted?: true;
	/** A field that only some objects get: one without it does not list it. */
	added?: true;
};

const isPrivate = (m: B.Node): boolean =>
	m.type === 'ClassPrivateProperty' || m.type === 'ClassPrivateMethod';

const lower = (s: string | null): string => (s ?? '').toLowerCase();
