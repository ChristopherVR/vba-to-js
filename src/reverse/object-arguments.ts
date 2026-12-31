// `undefined` as an argument. For a parameter `As Object` it is Nothing, as VBA takes no Empty for an
// object (error 13); for another that has to be given it is Empty; an optional one is left out.
import type * as B from '@babel/types';
import type { ExpressionWriter } from './expressions';
import { declaredFunction } from './function-shape';
import { annotated } from './params';

type Parameters = readonly B.Node[];

/** The parameters of the function or method of the program a callee names. */
export function parametersOf(x: ExpressionWriter, callee: B.Node): Parameters | null {
	const { ctx } = x;
	if (callee.type === 'Identifier') {
		const own = declaredFunction(ctx.info.source.program?.body ?? [], callee.name);
		const from = ctx.imported.get(callee.name);
		return (own ?? (from && ctx.program.functionDeclaration(from.name)))?.params ?? null;
	}
	if (callee.type !== 'MemberExpression' || callee.computed) return null;
	if (callee.property.type !== 'Identifier') return null;
	const module = callee.object.type === 'Identifier' && ctx.namespaces.get(callee.object.name);
	if (module) {
		const { body } = ctx.program.modules.get(module.toLowerCase())?.source.program ?? { body: [] };
		return declaredFunction(body, callee.property.name)?.params ?? null;
	}
	const cls = callee.object.type === 'ThisExpression' ? ctx.info.cls : x.classOf(callee.object);
	const { name } = callee.property;
	const method = cls && ctx.program.classDeclaration(cls.name)?.body.body;
	for (const m of method ?? [])
		if (m.type === 'ClassMethod' && m.key.type === 'Identifier' && m.key.name === name)
			return m.params;
	return null;
}

const plainOf = (p: B.Node): B.Node => (p.type === 'TSParameterProperty' ? p.parameter : p);

const isRequired = (written: B.Node | undefined): boolean => {
	const p = written && plainOf(written);
	if (!p || p.type === 'AssignmentPattern' || p.type === 'RestElement') return false;
	return !(p.type === 'Identifier' && p.optional);
};

/** What `undefined` is as an argument of a call: Nothing, Empty, or '' for one that is left out. */
export function undefinedArgument(
	x: ExpressionWriter,
	callee: B.Node | undefined,
	params: Parameters | null,
): (i: number) => string {
	if (!x.ctx.handwritten) return () => '';
	if (params)
		return (i) => (isObject(x, params[i]) ? 'Nothing' : isRequired(params[i]) ? 'Empty' : '');
	// A method of an object that is known only when the program runs: any of that name.
	const name =
		callee?.type === 'MemberExpression' && !callee.computed && callee.property.type === 'Identifier'
			? callee.property.name
			: null;
	const methods = name === null ? [] : x.functions.method(name);
	return (i) => (methods.some((m) => isRequired((m as B.ClassMethod).params?.[i])) ? 'Empty' : '');
}

/** Whether a parameter is declared As Object. */
export function isObject(x: ExpressionWriter, written: B.Node | undefined): boolean {
	const p = written && plainOf(written);
	if (p?.type !== 'Identifier' || p.optional) return false;
	const t = annotated(p, x.ctx);
	return t.object && !t.list && !t.array && !t.promise;
}
