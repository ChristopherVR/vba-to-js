// Classes as the TypeScript compiler writes them for JavaScript from before `class`:
// `__extends(Dog, _super);` and, in the constructor, `var _this = _super.call(this, name) || this;`.
// Both are said here the way that programs wrote them by hand, which constructor-functions.ts reads.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import { isMember, memberName, nameOf } from './constructor-bodies';
import { declared, type HandFile } from './files';
import { find, id, isFunction, member, run, self } from './rewrite';

/** `_super.call(this, a)` of `_super.call(this, a) || this`, and of the form with `_super !== null`. */
function baseCall(e: B.Node | null | undefined): B.CallExpression | null {
	const at = e && plain(e);
	if (at?.type !== 'LogicalExpression') return null;
	if (at.operator === '||' && plain(at.right).type === 'ThisExpression') {
		const left = plain(at.left);
		const c = left.type === 'LogicalExpression' ? plain(left.right) : left;
		const isIt =
			c.type === 'CallExpression' &&
			isMember(c.callee) &&
			/^(?:call|apply)$/.test(memberName(c.callee) ?? '') &&
			c.arguments[0]?.type === 'ThisExpression';
		return isIt ? c : null;
	}
	return null;
}

/** The constructor without what it gives back, which is the object it was called for. */
function constructorBody(body: B.BlockStatement): void {
	const names = new Set<string>();
	body.body = body.body.flatMap((s): B.Statement[] => {
		if (s.type === 'ReturnStatement') {
			const base = baseCall(s.argument);
			if (base) return [Object.assign(run(base), { loc: s.loc ?? null })];
			return names.has(nameOf(s.argument) ?? '') ? [] : [s];
		}
		const [v, more] = s.type === 'VariableDeclaration' ? s.declarations : [];
		const base = more ? null : baseCall(v?.init);
		if (!v || !base) return [s];
		names.add(nameOf(v.id) ?? '');
		v.init = self() as B.Expression;
		return [Object.assign(run(base), { loc: s.loc ?? null }), s];
	});
	if (!names.size) return;
	// `_this` in the constructor itself is `this`.
	const [name] = names;
	const isIt = (n: B.Node): n is B.Identifier => n.type === 'Identifier' && n.name === name;
	const inner = find(body, isIt, (n) => !isFunction(n));
	if (find(body, isIt).length > inner.length) return;
	body.body = body.body.filter(
		(s) => !(s.type === 'VariableDeclaration' && nameOf(s.declarations[0]?.id) === name),
	);
	for (const n of inner) Object.assign(n, { type: 'ThisExpression' });
}

export function compiledClasses(files: readonly HandFile[]): void {
	for (const { program } of files) {
		const isHelper = (v: B.VariableDeclarator): boolean => nameOf(v.id) === '__extends';
		if (
			!program.body.some((s) => s.type === 'VariableDeclaration' && s.declarations.some(isHelper))
		)
			continue;
		program.body = program.body.filter((s) => {
			const d = declared(s);
			if (d.type !== 'VariableDeclaration') return true;
			d.declarations = d.declarations.filter((v) => !isHelper(v));
			return d.declarations.length > 0;
		});
		for (const c of find(program, (n): n is B.CallExpression => n.type === 'CallExpression'))
			if (nameOf(c.callee) === '__extends') c.callee = member(id('util'), 'inherits');
		for (const f of find(program, (n): n is B.Function => isFunction(n)))
			if (f.body.type === 'BlockStatement') constructorBody(f.body);
	}
}
