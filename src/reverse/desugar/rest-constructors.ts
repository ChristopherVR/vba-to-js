// `constructor(...parts)` of a class that something makes with a spread (`new Path(...xs)`,
// `super(...parts)`): VBA passes no array as separate arguments, so the parameter is one array and
// each `new` and `super` gives it one.
import type * as B from '@babel/types';
import type { ClassPlace, Project } from './files';
import { find } from './rewrite';

type Call = B.CallExpression | B.NewExpression;

const constructorOf = ({ node }: ClassPlace): B.ClassMethod | undefined =>
	node.body.body.find(
		(m): m is B.ClassMethod => m.type === 'ClassMethod' && m.kind === 'constructor',
	);

export function restConstructors(project: Project, classes: readonly ClassPlace[]): void {
	const byName = new Map(classes.map((c) => [c.name, c]));
	/** The class whose constructor `new c()` runs. */
	const maker = (c: ClassPlace | undefined, depth = 0): ClassPlace | undefined => {
		if (!c || depth > 100 || constructorOf(c)) return c;
		const base = c.node.superClass;
		return base?.type === 'Identifier' ? maker(byName.get(base.name), depth + 1) : undefined;
	};
	const calls = new Map<ClassPlace, Call[]>();
	const add = (c: ClassPlace | undefined, found: readonly Call[]): void => {
		if (c) calls.set(c, [...(calls.get(c) ?? []), ...found]);
	};
	for (const { program } of project.files)
		for (const n of find(program, (n): n is B.NewExpression => n.type === 'NewExpression'))
			if (n.callee.type === 'Identifier') add(maker(byName.get(n.callee.name)), [n]);
	for (const c of classes) {
		const base = c.node.superClass;
		if (base?.type !== 'Identifier') continue;
		const supers = find(
			constructorOf(c),
			(n): n is B.CallExpression => n.type === 'CallExpression' && n.callee.type === 'Super',
		);
		add(maker(byName.get(base.name)), supers);
	}
	for (const [c, made] of calls) {
		const params = constructorOf(c)?.params ?? [];
		const from = params.length - 1;
		const rest = params[from];
		if (rest?.type !== 'RestElement' || rest.argument.type !== 'Identifier') continue;
		const spreads = (n: Call): boolean =>
			n.arguments.some((a, i) => i >= from && a.type === 'SpreadElement');
		if (!made.some(spreads)) continue;
		project.note(
			c.file,
			rest,
			`A call spreads an array into this rest parameter, which VBA cannot do: it is one array argument, and each new ${c.name} passes its items as an array`,
		);
		params[from] = {
			...rest.argument,
			typeAnnotation: rest.typeAnnotation ?? rest.argument.typeAnnotation ?? null,
		} as B.Identifier;
		for (const n of made) {
			const items = n.arguments.slice(from);
			while (n.arguments.length < from)
				n.arguments.push({ type: 'Identifier', name: 'undefined' } as B.Identifier);
			n.arguments = [
				...n.arguments.slice(0, from),
				{ type: 'ArrayExpression', elements: items } as unknown as B.ArrayExpression,
			];
		}
	}
}
