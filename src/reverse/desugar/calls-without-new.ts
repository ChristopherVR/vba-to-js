// `Box(1)` of a constructor function that begins with `if (!(this instanceof Box)) return new Box(n);`
// is `new Box(1)`: a class is never called.
import type * as B from '@babel/types';
import { find, id, rewrite } from './rewrite';

/** Classes that were such functions. */
export const callable = new WeakSet<B.ClassDeclaration>();

const isClass = (n: B.Node): n is B.ClassDeclaration => n.type === 'ClassDeclaration';

const isImport = (n: B.Node): n is B.ImportSpecifier | B.ImportDefaultSpecifier =>
	n.type === 'ImportSpecifier' || n.type === 'ImportDefaultSpecifier';

const isWalk = (c: B.Node): boolean =>
	c.type === 'MemberExpression' &&
	c.property.type === 'Identifier' &&
	/^(?:map|flatMap|from)$/.test(c.property.name);

/** `(c) => new Money(c)`. */
function maker(c: B.ClassDeclaration, name: B.Identifier): B.ArrowFunctionExpression {
	const made = c.body.body.find(
		(m): m is B.ClassMethod => m.type === 'ClassMethod' && m.kind === 'constructor',
	);
	const params = (made?.params ?? []).flatMap((p) => (p.type === 'Identifier' ? [id(p.name)] : []));
	const body = { type: 'NewExpression', callee: id(name.name), arguments: params };
	return {
		...{ type: 'ArrowFunctionExpression', params: params.map((p) => id(p.name)), body },
		...{ async: false, expression: true, loc: name.loc },
	} as unknown as B.ArrowFunctionExpression;
}

export function withNew(programs: readonly B.Program[]): void {
	const namesIn = (p: B.Program): string[] =>
		find(p, isClass).flatMap((c) => (callable.has(c) && c.id ? [c.id.name] : []));
	const all = new Set(programs.flatMap(namesIn));
	if (!all.size) return;
	for (const program of programs) {
		const names = new Set(namesIn(program));
		for (const { local } of find(program, isImport)) if (all.has(local.name)) names.add(local.name);
		if (!names.size) continue;
		rewrite(program, (n) => {
			const [f] = n.type === 'CallExpression' ? n.arguments : [];
			if (n.type === 'CallExpression' && f?.type === 'Identifier' && names.has(f.name)) {
				// `amounts.map(Money)`: a function that makes each of them.
				const c = programs.flatMap((p) => find(p, isClass)).find((x) => x.id?.name === f.name);
				if (c && callable.has(c) && isWalk(n.callee)) n.arguments[0] = maker(c, f);
			}
			if (n.type !== 'CallExpression' || n.callee.type !== 'Identifier') return undefined;
			return names.has(n.callee.name)
				? ({ ...n, type: 'NewExpression' } as unknown as B.NewExpression)
				: undefined;
		});
	}
}
