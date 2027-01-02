// `spec[2]` of `spec: [string, number, number?]`: the array may be shorter, which is error 9 in VBA.
// `spec.at(2)` gives undefined there.
import type * as B from '@babel/types';
import type { Project } from './files';
import { Receivers } from './receivers';
import { call, find, member, rewrite } from './rewrite';

const isLeftOut = (t: B.Node | undefined): boolean =>
	t?.type === 'TSOptionalType' || (t?.type === 'TSNamedTupleMember' && !!t.optional);

const isOptional = (t: B.Node): boolean =>
	t.type === 'TSTupleType' && t.elementTypes.some(isLeftOut);

export function optionalItems(project: Project): void {
	if (!project.files.some(({ program }) => find(program, (n): n is B.Node => isOptional(n)).length))
		return;
	const receivers = new Receivers(project, true);
	const mayLack = (t: B.Node | null, index: number, depth = 0): boolean => {
		if (!t || depth > 9) return false;
		const of = (x: B.Node | null): boolean => mayLack(x, index, depth + 1);
		if (t.type === 'TSTupleType') return isLeftOut(t.elementTypes[index]);
		if (t.type === 'TSUnionType') return t.types.some(of);
		if (t.type === 'TSTypeOperator' || t.type === 'TSParenthesizedType')
			return of(t.typeAnnotation);
		const name = t.type === 'TSTypeReference' && t.typeName.type === 'Identifier';
		return name && of(project.aliasNamed((t.typeName as B.Identifier).name));
	};
	for (const { program } of project.files)
		rewrite(program, (n, parent, key) => {
			if (n.type !== 'MemberExpression' || !n.computed) return undefined;
			const isWritten =
				(parent?.type === 'AssignmentExpression' && key === 'left') ||
				/^(?:Update|Unary)Expression$/.test(parent?.type ?? '') ||
				(/^ForOfStatement$|Pattern$/.test(parent?.type ?? '') && key !== 'right');
			const { property: at } = n;
			if (isWritten || at.type !== 'NumericLiteral') return undefined;
			if (!mayLack(receivers.declaredAs(n.object).type, at.value)) return undefined;
			return Object.assign(call(member(n.object as B.Expression, 'at'), [at]), { loc: n.loc });
		});
}
