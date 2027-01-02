// `Object.assign(target, a, ...list)`: one object gets what all the objects of a list have. Written as
// `list.reduce((made, next) => Object.assign(made, next), Object.assign(target, a))`.
import type * as B from '@babel/types';
import type { Project } from './files';
import { call, id, member, rewrite } from './rewrite';

const isAssign = (n: B.Node): n is B.CallExpression =>
	n.type === 'CallExpression' &&
	n.callee.type === 'MemberExpression' &&
	!n.callee.computed &&
	n.callee.object.type === 'Identifier' &&
	n.callee.object.name === 'Object' &&
	n.callee.property.type === 'Identifier' &&
	n.callee.property.name === 'assign';

export function spreadAssigns(project: Project): void {
	for (const { program } of project.files)
		rewrite(program, (n) => {
			if (!isAssign(n)) return undefined;
			const at = n.arguments.findIndex((a) => a.type === 'SpreadElement');
			const list = n.arguments[at];
			if (at < 1 || list?.type !== 'SpreadElement') return undefined;
			const assign = (args: B.CallExpression['arguments']): B.CallExpression =>
				call(member(id('Object'), 'assign'), args);
			const before = n.arguments.slice(0, at);
			const start = before.length > 1 ? assign(before) : (before[0] as B.Expression);
			const [made, next] = [project.names.fresh('made'), project.names.fresh('next')];
			const each = {
				type: 'ArrowFunctionExpression',
				params: [id(made), id(next)],
				body: assign([id(made), id(next)]),
				expression: true,
				async: false,
			} as unknown as B.Expression;
			const all = call(member(list.argument, 'reduce'), [each, start]);
			const rest = n.arguments.slice(at + 1);
			return rest.length ? assign([all, ...rest]) : all;
		});
}
