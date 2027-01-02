// What older JavaScript says in another way: a method as a property that holds a function with its
// own `this`, `var App = App || {};`, and `Array.apply(null, list)`.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import type { Project } from './files';
import { find, isFunction, keyName, rewrite } from './rewrite';
import { expression } from './steps/code';

const named = (n: B.Node | null | undefined, name: string): boolean =>
	n?.type === 'Identifier' && n.name === name;

/** Methods of arrays and texts that older engines lack, which programs ask for first. */
const NEWER =
	/^(?:at|findLast|findLastIndex|flat|flatMap|includes|replaceAll|padStart|padEnd|trimStart|trimEnd|startsWith|endsWith|repeat|matchAll)$/;

/** `xs.at?.(-1)`, where the program has no member of that name itself: VBA always has the method. */
function newerMethods(project: Project): void {
	const own = new Set<string | null>();
	for (const { program } of project.files)
		for (const n of find(program, (n): n is B.ObjectProperty =>
			/^(?:Object|Class)(?:Property|Method)$/.test(n.type),
		))
			own.add(keyName(n));
	for (const { program } of project.files)
		rewrite(program, (n) => {
			if (n.type !== 'OptionalCallExpression' || !n.optional) return undefined;
			const { callee } = n;
			if (callee.type !== 'MemberExpression' || callee.computed) return undefined;
			if (callee.property.type !== 'Identifier' || !NEWER.test(callee.property.name))
				return undefined;
			if (own.has(callee.property.name)) return undefined;
			const { arguments: args, loc } = n;
			return { type: 'CallExpression', callee, arguments: args, loc } as B.CallExpression;
		});
}

const usesThis = (f: B.FunctionExpression): boolean =>
	find(
		f.body,
		(n): n is B.ThisExpression => n.type === 'ThisExpression',
		(n) => !isFunction(n) || n.type === 'ArrowFunctionExpression',
	).length > 0;

export function oldIdioms(project: Project): void {
	newerMethods(project);
	for (const { program } of project.files)
		rewrite(program, (n) => {
			if (n.type === 'ObjectProperty' && n.value.type === 'FunctionExpression') {
				if (n.computed || keyName(n) === null || n.value.id || !usesThis(n.value)) return undefined;
				const { params, body, async, generator } = n.value;
				return {
					...{ type: 'ObjectMethod', kind: 'method', key: n.key, computed: false, loc: n.loc },
					...{ params, body, async, generator },
				} as unknown as B.ObjectMethod;
			}
			if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier' && n.init) {
				const e = plain(n.init);
				const isSelf =
					e.type === 'LogicalExpression' && e.operator === '||' && named(plain(e.left), n.id.name);
				if (isSelf) n.init = e.right;
				return undefined;
			}
			if (n.type !== 'CallExpression' || n.callee.type !== 'MemberExpression') return undefined;
			const { object, property } = n.callee;
			const [self, list] = n.arguments;
			if (!named(object, 'Array') || !named(property, 'apply') || n.arguments.length !== 2)
				return undefined;
			if (self?.type !== 'NullLiteral' && !named(self, 'undefined') && !named(self, 'Array'))
				return undefined;
			return expression('Array.from($list)', { list: list as B.Expression });
		});
}
