// `abstract class Command { undo?(x: number): number; }`: a method that the classes below may have or
// not. It is one of an interface then, `CommandOptions`, which each of the classes implements: what
// VBA and the other passes do about such a method is the same as for one of an interface.
import type * as B from '@babel/types';
import type { ClassPlace, Project } from './files';
import { exported, id, keyName } from './rewrite';
import { Signature } from './signatures';

const isOptional = (m: B.Node): m is B.TSDeclareMethod =>
	m.type === 'TSDeclareMethod' && m.optional === true && !m.static && keyName(m) !== null;

/** Moves the optional methods that classes declare into interfaces. */
export function optionalClassMethods(project: Project): void {
	const classes = project.classes();
	const below = (c: ClassPlace): ClassPlace[] =>
		classes
			.filter(
				({ node }) => node.superClass?.type === 'Identifier' && node.superClass.name === c.name,
			)
			.flatMap((d) => [d, ...below(d)]);
	for (const c of classes) {
		const { body } = c.node.body;
		const moved = body.filter(isOptional);
		if (!moved.length) continue;
		const name = project.names.fresh(`${c.name}Options`);
		const d = {
			type: 'TSInterfaceDeclaration',
			id: id(name),
			body: {
				type: 'TSInterfaceBody',
				body: moved.map((m) => new Signature(project, m, c.node).declaration(keyName(m) as string)),
			},
		} as unknown as B.TSInterfaceDeclaration;
		c.node.body.body = body.filter((m) => !isOptional(m));
		c.file.program.body.push(project.files.length > 1 ? exported(d) : d);
		for (const one of [c, ...below(c)]) {
			project.share(c.file, one.file, [name]);
			(one.node.implements ??= []).push({
				type: 'TSExpressionWithTypeArguments',
				expression: id(name),
			} as B.TSExpressionWithTypeArguments);
		}
	}
}
