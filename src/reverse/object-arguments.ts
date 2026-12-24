// Arguments for parameters `As Object`: undefined is Nothing there, as VBA takes no Empty for an
// object (error 13).
import type * as B from '@babel/types';
import type { ExpressionWriter } from './expressions';
import { declaredFunction } from './function-shape';
import { annotated } from './params';

type Parameters = readonly B.Node[];

/** The parameters of the function or method of the program a callee names. */
function parametersOf(x: ExpressionWriter, callee: B.Node): Parameters | null {
	const { ctx } = x;
	if (callee.type === 'Identifier') {
		const own = declaredFunction(ctx.info.source.program?.body ?? [], callee.name);
		const from = ctx.imported.get(callee.name);
		return (own ?? (from && ctx.program.functionDeclaration(from.name)))?.params ?? null;
	}
	if (callee.type !== 'MemberExpression' || callee.computed) return null;
	if (callee.property.type !== 'Identifier') return null;
	const cls = callee.object.type === 'ThisExpression' ? ctx.info.cls : x.classOf(callee.object);
	const { name } = callee.property;
	const method = cls && ctx.program.classDeclaration(cls.name)?.body.body;
	for (const m of method ?? [])
		if (m.type === 'ClassMethod' && m.key.type === 'Identifier' && m.key.name === name)
			return m.params;
	return null;
}

/** Which arguments of a call are for parameters declared As Object. */
export function objectParameters(x: ExpressionWriter, callee: B.Node | undefined): boolean[] {
	if (!callee || !x.ctx.handwritten) return [];
	return (parametersOf(x, callee) ?? []).map((p) => {
		if (p.type !== 'Identifier' || p.optional) return false;
		const t = annotated(p, x.ctx);
		return t.object && !t.list && !t.array && !t.promise;
	});
}
