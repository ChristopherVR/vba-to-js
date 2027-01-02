// The constructors of classes that a function makes, and of those below them (made-classes.ts): each
// hands the variables of the function on to the one above it.
import type * as B from '@babel/types';
import { plainConstructor, restConstructor } from './captured-class';
import type { ClassOrigin } from './class-origin';
import type { Project } from './files';
import { find } from './rewrite';

export const isMaker = (m: B.Node): m is B.ClassMethod =>
	m.type === 'ClassMethod' && m.kind === 'constructor';

/** Gives a class without a constructor one that hands on what the one above it takes. */
export function addMaker(project: Project, c: B.ClassDeclaration): void {
	if (c.body.body.some(isMaker)) return;
	const above = ofBase(project, c);
	const isError = c.superClass?.type === 'Identifier' && /Error$/.test(c.superClass.name);
	c.body.body.unshift(
		above.some((p) => p.type === 'RestElement')
			? restConstructor(project)
			: plainConstructor(project, above.length || Number(isError), !!c.superClass),
	);
}

/** The calls of its constructor in the classes below it, which get one that calls it. */
export function supers(
	project: Project,
	c: B.ClassDeclaration,
	below: readonly B.ClassDeclaration[],
): B.CallExpression[] {
	const params = c.body.body.find(isMaker)?.params ?? [];
	const hasRest = params.some((p) => p.type === 'RestElement');
	return below.flatMap((x) => {
		if (!x.body.body.some(isMaker))
			x.body.body.unshift(
				hasRest ? restConstructor(project) : plainConstructor(project, params.length, true),
			);
		return find(
			x.body.body.find(isMaker) as B.Node,
			(n): n is B.CallExpression => n.type === 'CallExpression' && n.callee.type === 'Super',
		);
	});
}

/** What the objects of the class above one know of their classes. */
export function madeBy(
	project: Project,
	c: B.ClassDeclaration,
): NonNullable<ClassOrigin['madeBy']> {
	const base = c.superClass?.type === 'Identifier' ? c.superClass.name : '';
	const above = project.classes().find((x) => x.name === base);
	return (above?.node.body as ClassOrigin | undefined)?.madeBy ?? [];
}

function ofBase(project: Project, c: B.ClassDeclaration): B.ClassMethod['params'] {
	const classes = project.classes();
	let at: B.Class | undefined = c;
	for (let depth = 0; at && depth < 50; depth++) {
		const base: B.Node | null | undefined = at.superClass;
		at = classes.find((x) => base?.type === 'Identifier' && x.name === base.name)?.node;
		const maker = at?.body.body.find(isMaker);
		if (maker) return maker.params;
	}
	return [];
}
