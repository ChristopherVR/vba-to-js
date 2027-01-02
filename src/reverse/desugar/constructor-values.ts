// `stores.get(part.constructor)`: the class of an object as a value. The objects that stand for the
// classes (see class-objects.ts) are found by testing the object, the classes that extend others
// first:
//
//   function classOf(x: any): any { if (x instanceof Circle) return Circle; ... }
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import { ANY } from './annotations';
import type { HandFile, Project } from './files';
import { block, call, giveBack, id, rewrite, typed } from './rewrite';

const isConstructor = (n: B.Node): n is B.MemberExpression =>
	(n.type === 'MemberExpression' || n.type === 'OptionalMemberExpression') &&
	!n.computed &&
	n.object.type !== 'Super' &&
	n.property.type === 'Identifier' &&
	n.property.name === 'constructor';

/** Puts `classOf(x)` where the class of an object is a value. */
/** `isUsed`: whether variables hold what stands for a class, which `x.constructor === kind` asks of. */
export function constructorValues(project: Project, isUsed = false): void {
	const classes = project.classes();
	if (!classes.length) return;
	const names = new Set(classes.map((c) => c.name));
	const isClass = (e: B.Node): boolean => {
		const p = plain(e);
		return isConstructor(p) || (p.type === 'Identifier' && names.has(p.name));
	};
	const users: HandFile[] = [];
	let name: string | null = null;
	for (const file of project.files) {
		const named = new Set<B.Node>();
		rewrite(file.program, (n) => {
			// `x.constructor.name`, `(this.constructor as typeof Shape).count`.
			if (n.type === 'MemberExpression' || n.type === 'OptionalMemberExpression')
				named.add(plain(n.object));
			// `x.constructor === Shape`.
			if (n.type === 'BinaryExpression' && isClass(n.left) && isClass(n.right)) {
				named.add(plain(n.left));
				named.add(plain(n.right));
			}
			// `x.constructor === kind` of a variable: class-objects.ts.
			if (isUsed && n.type === 'BinaryExpression' && plain(n.right).type === 'Identifier')
				named.add(plain(n.left));
			if (n.type === 'AssignmentExpression') named.add(n.left);
			// `new this.constructor()` is known where each class has its methods (own-class.ts).
			if (n.type === 'NewExpression') {
				const made = plain(n.callee);
				if (isConstructor(made) && made.object.type === 'ThisExpression') named.add(made);
			}
			if (!isConstructor(n) || named.has(n)) return undefined;
			name ??= project.names.fresh('classOf');
			if (!users.includes(file)) users.push(file);
			return Object.assign(call(id(name), [n.object as B.Expression]), { loc: n.loc ?? null });
		});
	}
	const [home, ...others] = users;
	if (!home || name === null) return;
	const made = name as string;
	home.program.body.push(classOf(made, project));
	for (const user of others) project.share(home, user, [made]);
}

function classOf(name: string, project: Project): B.FunctionDeclaration {
	const classes = project.classes();
	const base = new Map(
		classes.map(({ name: own, node }) => [
			own,
			node.superClass?.type === 'Identifier' ? node.superClass.name : null,
		]),
	);
	const depth = (own: string | null | undefined, at = 0): number =>
		own && at < 50 && base.has(own) ? 1 + depth(base.get(own), at + 1) : 0;
	const tests = classes
		.filter((c) => !c.node.abstract)
		.sort((a, b) => depth(b.name) - depth(a.name))
		.map(
			(c) =>
				({
					type: 'IfStatement',
					test: {
						type: 'BinaryExpression',
						operator: 'instanceof',
						left: id('x'),
						right: id(c.name),
					},
					consequent: giveBack(id(c.name)),
				}) as B.IfStatement,
		);
	return {
		type: 'FunctionDeclaration',
		id: id(name),
		params: [{ ...id('x'), typeAnnotation: typed(ANY) }],
		body: block([...tests, giveBack(id('undefined'))]),
		async: false,
		generator: false,
		returnType: typed(ANY),
	} as unknown as B.FunctionDeclaration;
}
