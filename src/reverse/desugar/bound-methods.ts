// `this.tick = this.tick.bind(this)` in a constructor: the object keeps one function for its method,
// which `bus.on(this.tick)` and `bus.off(this.tick)` both hand over. The function gets a field of its
// own, `tickBound`, and calls go on to the method.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import type { Project } from './files';
import { isMember, memberName, Methods } from './methods';
import { find, id, member, rewrite, run, self, store, typed } from './rewrite';
import { Signature } from './signatures';

const isClass = (n: B.Node): n is B.ClassDeclaration | B.ClassExpression =>
	n.type === 'ClassDeclaration' || n.type === 'ClassExpression';

/** The method that `this.m = this.m.bind(this)` keeps. */
function keeps(n: B.Node): string | null {
	if (n.type !== 'ExpressionStatement' || n.expression.type !== 'AssignmentExpression') return null;
	const { left, operator } = n.expression;
	const right = plain(n.expression.right);
	if (operator !== '=' || !isMember(left) || left.object.type !== 'ThisExpression') return null;
	if (right.type !== 'CallExpression' || !isMember(right.callee)) return null;
	const from = plain(right.callee.object);
	return memberName(right.callee) === 'bind' &&
		right.arguments.length === 1 &&
		right.arguments[0]?.type === 'ThisExpression' &&
		isMember(from) &&
		from.object.type === 'ThisExpression' &&
		memberName(from) === memberName(left)
		? memberName(left)
		: null;
}

/** `this.m = this.m.bind(this);` */
export const isBinding = (n: B.Node): n is B.ExpressionStatement => keeps(n) !== null;

/** Gives the kept functions their fields; what it returns has the field of each such method. */
export function boundMethods(project: Project): Map<B.Node, string> {
	const out = new Map<B.Node, string>();
	if (!project.files.some(({ program }) => find(program, isBinding).length)) return out;
	const methods = new Methods(project);
	for (const { program } of project.files)
		for (const c of find(program, isClass))
			for (const made of c.body.body.filter(
				(m): m is B.ClassMethod => m.type === 'ClassMethod' && m.kind === 'constructor',
			))
				rewrite(made.body, (n) => {
					const name = keeps(n);
					const found = name !== null && methods.in(c, name);
					if (!found) return undefined;
					const field = out.get(found.m) ?? project.names.fresh(`${name}Bound`);
					const signature = new Signature(project, found.m, found.own);
					if (!out.has(found.m))
						c.body.body.unshift({
							type: 'ClassProperty',
							key: id(field),
							value: null,
							static: false,
							computed: false,
							typeAnnotation: typed(signature.type()),
						} as unknown as B.ClassProperty);
					out.set(found.m, field);
					return run(
						store(member(self(), field), signature.forward(member(self(), name as string))),
					);
				});
	return out;
}
