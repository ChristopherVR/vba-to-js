// `get [Symbol.toStringTag]() { return 'Money'; }`: the text of such an object is `[object Money]`.
// The getter gets a plain name, and a class with no `toString` of its own one that says so.
// `[Symbol.toPrimitive](hint)` is what both `toString` and `valueOf` ask, each with its own hint.
import type * as B from '@babel/types';
import type { Project } from './files';
import { id, keyName } from './rewrite';
import { code } from './steps/code';

const isOf = (key: B.Node, name: string): boolean =>
	key.type === 'MemberExpression' &&
	!key.computed &&
	key.object.type === 'Identifier' &&
	key.object.name === 'Symbol' &&
	key.property.type === 'Identifier' &&
	key.property.name === name;

export function stringTags(project: Project): void {
	for (const { node } of project.classes()) {
		const { body } = node.body;
		primitives(project, body);
		const tag = body.find(
			(m): m is B.ClassMethod | B.ClassProperty =>
				(m.type === 'ClassMethod' || m.type === 'ClassProperty') &&
				!!m.computed &&
				isOf(m.key, 'toStringTag'),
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

function primitives(project: Project, body: B.ClassBody['body']): void {
	const given = body.find(
		(m): m is B.ClassMethod =>
			m.type === 'ClassMethod' && !!m.computed && isOf(m.key, 'toPrimitive'),
	);
	if (!given) return;
	const name = project.names.fresh('toPrimitive');
	given.key = id(name);
	given.computed = false;
	const [made] = code(
		"class C { toString() { return this.$name('string'); } valueOf() { return this.$name('number'); } }",
		{ name },
	) as [B.ClassDeclaration];
	body.push(...made.body.body.filter((m) => !body.some((o) => keyName(o) === keyName(m))));
}
