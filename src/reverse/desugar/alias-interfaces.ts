// `type Visitor = { enter?(n: Node): void; leave?(n: Node): void }` is what an interface of these
// members is. An object may leave out the optional methods, and what asks for them goes by the
// interface (optional-members.ts), so the alias is written as one.
import type * as B from '@babel/types';
import { callSignature } from '../acting-types';
import type { Project } from './files';
import { rewrite } from './rewrite';

/** Whether a type has a method that may be left out. */
const hasOptional = (t: B.TSTypeLiteral): boolean =>
	t.members.some((m) => m.type === 'TSMethodSignature' && !!m.optional) &&
	t.members.every((m) => m.type === 'TSMethodSignature' || m.type === 'TSPropertySignature') &&
	!callSignature(t);

export function aliasInterfaces(project: Project): void {
	for (const { program } of project.files)
		rewrite(program, (n) => {
			if (n.type !== 'TSTypeAliasDeclaration') return undefined;
			const t = n.typeAnnotation;
			if (t.type !== 'TSTypeLiteral' || !hasOptional(t)) return undefined;
			const { id, typeParameters, loc } = n;
			return {
				...{ type: 'TSInterfaceDeclaration', id, typeParameters, extends: [], loc },
				body: { type: 'TSInterfaceBody', body: t.members, loc: t.loc },
			} as unknown as B.TSInterfaceDeclaration;
		});
}
