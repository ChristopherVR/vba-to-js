// `MaxStack.of(1, 2)`, where `of` is a static method of `Stack` that makes `new this()`: the class that
// is asked gets a method of its own, so that `this` is that class in it.
import type * as B from '@babel/types';
import type { Project } from './files';
import { bindsThis, copyOf, find, keyName, rewrite } from './rewrite';

type Class = B.ClassDeclaration;

/** Whether a method makes an object of the class it is called on. */
function makesOwn(m: B.ClassMethod): boolean {
	let found = false;
	rewrite(m.body, (n) => {
		if (bindsThis(n)) return false;
		found ||= n.type === 'NewExpression' && n.callee.type === 'ThisExpression';
		return undefined;
	});
	return found;
}

export function inheritedStatics(project: Project): void {
	const classes = new Map<string, Class>();
	for (const { program } of project.files)
		for (const c of find(program, (n): n is Class => n.type === 'ClassDeclaration'))
			if (c.id) classes.set(c.id.name, c);
	const ownOf = (c: Class, name: string): B.ClassMethod | undefined =>
		c.body.body.find(
			(m): m is B.ClassMethod => m.type === 'ClassMethod' && m.static && keyName(m) === name,
		);
	const baseOf = (c: Class | undefined): Class | undefined =>
		c?.superClass?.type === 'Identifier' ? classes.get(c.superClass.name) : undefined;
	for (const { program } of project.files)
		for (const n of find(program, (x): x is B.MemberExpression => x.type === 'MemberExpression')) {
			if (n.computed || n.object.type !== 'Identifier') continue;
			const asked = classes.get(n.object.name);
			const name = keyName({ key: n.property } as B.Node);
			if (!asked || name === null || ownOf(asked, name)) continue;
			for (let at = baseOf(asked), left = 50; at && left > 0; at = baseOf(at), left--) {
				const found = ownOf(at, name);
				if (!found) continue;
				// (A private name means that class alone.)
				const hasPrivate = find(found, (x): x is B.PrivateName => x.type === 'PrivateName').length;
				if (makesOwn(found) && !hasPrivate)
					asked.body.body.push(copyOf(found as B.Node as B.Expression) as B.Node as B.ClassMethod);
				break;
			}
		}
}
