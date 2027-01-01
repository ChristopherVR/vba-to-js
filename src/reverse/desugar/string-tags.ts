// `get [Symbol.toStringTag]() { return 'Money'; }`: the text of such an object is `[object Money]`.
// The getter gets a plain name, and a class with no `toString` of its own one that says so.
import type * as B from '@babel/types';
import type { Project } from './files';
import { id, keyName } from './rewrite';
import { code } from './steps/code';

const isTag = (key: B.Node): boolean =>
	key.type === 'MemberExpression' &&
	!key.computed &&
	key.object.type === 'Identifier' &&
	key.object.name === 'Symbol' &&
	key.property.type === 'Identifier' &&
	key.property.name === 'toStringTag';

export function stringTags(project: Project): void {
	for (const { node } of project.classes()) {
		const { body } = node.body;
		const tag = body.find(
			(m): m is B.ClassMethod | B.ClassProperty =>
				(m.type === 'ClassMethod' || m.type === 'ClassProperty') && !!m.computed && isTag(m.key),
		);
		if (!tag) continue;
		const name = project.names.fresh('stringTag');
		tag.key = id(name);
		tag.computed = false;
		if (body.some((m) => keyName(m) === 'toString')) continue;
		const [made] = code('class C { toString(): string { return `[object ${this.$name}]`; } }', {
			name,
		}) as [B.ClassDeclaration];
		body.push(...made.body.body);
	}
}
