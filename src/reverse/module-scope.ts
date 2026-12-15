import type * as B from '@babel/types';
import type { ModuleContext } from './context';
import { declarationOf } from './file-header';
import { moduleMetadata } from './module-metadata';

/** Only collapse a generated module view whose methods still forward to the
 * matching declarations. Edited accessors must be diagnosed or translated. */
export function moduleScope(
	ctx: ModuleContext,
	body: readonly B.Statement[],
): B.Statement | undefined {
	const name = ctx.info.name;
	if (ctx.isClass || moduleMetadata(ctx.info.source.program)?.name !== name) return;
	const scope = body.find(
		(s) =>
			s.type === 'VariableDeclaration' &&
			s.kind === 'const' &&
			s.declarations.length === 1 &&
			s.declarations[0]?.id.type === 'Identifier' &&
			s.declarations[0].id.name === name,
	);
	if (scope?.type !== 'VariableDeclaration') return;
	const object = scope.declarations[0]?.init;
	if (object?.type !== 'ObjectExpression' || !object.properties.length) return;
	const variables = new Set<string>();
	const procedures = new Set<string>();
	for (const s of body) {
		const d = declarationOf(s);
		if (d.type === 'FunctionDeclaration' && d.id) procedures.add(d.id.name);
		if (d.type === 'VariableDeclaration' && d.kind === 'let')
			for (const v of d.declarations) if (v.id.type === 'Identifier') variables.add(v.id.name);
	}
	const getters = new Set<string>();
	const setters = new Set<string>();
	for (const p of object.properties) {
		if (p.type === 'SpreadElement' || p.computed || p.key.type !== 'Identifier') return;
		const key = p.key.name;
		if (p.type === 'ObjectProperty') {
			if (
				!p.shorthand ||
				p.value.type !== 'Identifier' ||
				p.value.name !== key ||
				!procedures.delete(key)
			)
				return;
			continue;
		}
		if (!variables.has(key) || p.body.body.length !== 1 || p.body.directives.length) return;
		const stmt = p.body.body[0];
		if (p.kind === 'get') {
			if (
				getters.has(key) ||
				p.params.length ||
				stmt?.type !== 'ReturnStatement' ||
				stmt.argument?.type !== 'Identifier' ||
				stmt.argument.name !== key
			)
				return;
			getters.add(key);
		} else {
			const arg = p.params[0];
			if (
				p.kind !== 'set' ||
				setters.has(key) ||
				p.params.length !== 1 ||
				arg?.type !== 'Identifier' ||
				arg.name === key ||
				stmt?.type !== 'ExpressionStatement'
			)
				return;
			const e = stmt.expression;
			if (
				e.type !== 'AssignmentExpression' ||
				e.operator !== '=' ||
				e.left.type !== 'Identifier' ||
				e.left.name !== key ||
				e.right.type !== 'Identifier' ||
				e.right.name !== arg.name
			)
				return;
			setters.add(key);
		}
	}
	if (getters.size !== setters.size || [...getters].some((key) => !setters.has(key))) return;
	ctx.namespaces.set(name, name);
	return scope;
}
