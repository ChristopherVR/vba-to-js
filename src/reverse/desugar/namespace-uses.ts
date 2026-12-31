// Where a file names what a module exports through `import * as shapes`: `shapes.area(c)`,
// `new shapes.Circle(2)`, `s: shapes.Sized`. A parameter or a local that is called `shapes` as well is not
// the module, in the function or the block that declares it.
import type * as B from '@babel/types';
import { find, isFunction, rewrite } from './rewrite';
import { patternNames } from './steps/bindings';

/** One use: the module's name and the name after the dot, in the node that has both. */
export interface NamespaceUse {
	readonly node: B.MemberExpression | B.TSQualifiedName;
	readonly space: B.Identifier;
	readonly name: B.Identifier;
}

export function namespaceUses(
	program: B.Program,
	isSpace: (name: string) => boolean,
): NamespaceUse[] {
	const hidden = hiddenIn(program, isSpace);
	const out: NamespaceUse[] = [];
	rewrite(program, (n) => {
		const [space, name] =
			n.type === 'MemberExpression' && !n.computed
				? [n.object, n.property]
				: n.type === 'TSQualifiedName'
					? [n.left, n.right]
					: [];
		if (space?.type !== 'Identifier' || name?.type !== 'Identifier') return;
		if (!isSpace(space.name) || hidden.has(space)) return;
		out.push({ node: n as NamespaceUse['node'], space, name });
	});
	return out;
}

/** The identifiers that stand for a parameter or a local. */
function hiddenIn(program: B.Program, isSpace: (name: string) => boolean): Set<B.Node> {
	const out = new Set<B.Node>();
	const hide = (scope: B.Node, declared: readonly (B.Node | null | undefined)[]): void => {
		const names = new Set(
			declared.flatMap((d) => patternNames(d).map((n) => n.name)).filter(isSpace),
		);
		if (!names.size) return;
		for (const i of find(scope, (n): n is B.Identifier => n.type === 'Identifier'))
			if (names.has(i.name)) out.add(i);
	};
	rewrite(program, (n) => {
		if (isFunction(n)) hide(n, n.params);
		else if (n.type === 'CatchClause') hide(n, [n.param]);
		else if (n.type === 'BlockStatement') hide(n, n.body.flatMap(declaredBy));
		else if (n.type === 'SwitchStatement')
			hide(
				n,
				n.cases.flatMap((c) => c.consequent.flatMap(declaredBy)),
			);
		else if (n.type === 'ForStatement') hide(n, n.init ? declaredBy(n.init) : []);
		else if (n.type === 'ForOfStatement' || n.type === 'ForInStatement')
			hide(n, declaredBy(n.left));
	});
	return out;
}

const declaredBy = (n: B.Node): (B.Node | null | undefined)[] =>
	n.type === 'VariableDeclaration'
		? n.declarations.map((d) => d.id)
		: n.type === 'FunctionDeclaration' || n.type === 'ClassDeclaration'
			? [n.id]
			: [];
