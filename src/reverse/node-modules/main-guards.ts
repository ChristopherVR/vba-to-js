// `if (require.main === module) main();`: what a file does when Node runs it and not another file.
// VBA runs a procedure, so a file with exports gives that one too; in a file without, it is the
// code of the script.
import type * as B from '@babel/types';
import { find, id, isFunction, member } from '../desugar/rewrite';

const isName = (n: B.Node, name: string): boolean => n.type === 'Identifier' && n.name === name;

const isPart = (n: B.Node, object: string, property: string): boolean =>
	n.type === 'MemberExpression' &&
	!n.computed &&
	isName(n.object, object) &&
	isName(n.property, property);

/** `require.main === module`, `!module.parent`. */
function isGuard(n: B.Node): boolean {
	if (n.type === 'UnaryExpression')
		return n.operator === '!' && isPart(n.argument, 'module', 'parent');
	if (n.type !== 'BinaryExpression' || !/^===?$/.test(n.operator)) return false;
	const { left, right } = n;
	return (
		(isPart(left, 'require', 'main') && isName(right, 'module')) ||
		(isName(left, 'module') && isPart(right, 'require', 'main'))
	);
}

const given = (left: B.Node, right: B.Node): B.Statement =>
	({
		type: 'ExpressionStatement',
		expression: { type: 'AssignmentExpression', operator: '=', left, right },
	}) as unknown as B.Statement;

export function mainGuards(program: B.Program): void {
	if (!program.body.some((s) => s.type === 'IfStatement' && isGuard(s.test))) return;
	const isExport = (n: B.Node): n is B.MemberExpression =>
		isPart(n, 'module', 'exports') ||
		(n.type === 'MemberExpression' && isName(n.object, 'exports'));
	const hasExports = find(program, isExport, (n) => !isFunction(n)).length > 0;
	const last: B.Statement[] = [];
	program.body = program.body.flatMap((s) => {
		if (s.type !== 'IfStatement' || !isGuard(s.test)) return [s];
		const code = s.consequent.type === 'BlockStatement' ? s.consequent.body : [s.consequent];
		if (!hasExports) return code;
		const [only, more] = code;
		const call = only?.type === 'ExpressionStatement' && !more ? only.expression : null;
		const isCall = call?.type === 'CallExpression' && !call.arguments.length;
		const name = isCall && call.callee.type === 'Identifier' ? call.callee.name : null;
		const body = { type: 'BlockStatement', body: code, directives: [] } as unknown as B.Node;
		const start = {
			...{ type: 'FunctionExpression', id: null, params: [], body },
			...{ async: false, generator: false },
		} as unknown as B.Node;
		const to = member(member(id('module'), 'exports'), name ?? 'start');
		last.push(given(to, name === null ? start : id(name)));
		return [];
	});
	program.body.push(...last);
}
