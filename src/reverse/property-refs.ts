// The procedures of one property declare their parameters alike: Excel refuses `Property Get P(ByVal i
// As Long)` beside `Property Let P(ByRef i As Long, ...)`. The translator leaves `Ref` out where a
// procedure does not change the parameter, so what one of them has ByRef is ByRef in all.
import type * as B from '@babel/types';
import type { ModuleContext } from './context';
import { annotated } from './params';

const cache = new WeakMap<ModuleContext, Map<string, Set<number>>>();
const ACCESSOR = /^(?:get|let|set)_(.+)$/;

/** The positions of the parameters that a procedure of the property takes ByRef. */
export function propertyRefs(ctx: ModuleContext, property: string): ReadonlySet<number> {
	const known = cache.get(ctx) ?? read(ctx);
	cache.set(ctx, known);
	return known.get(property.toLowerCase()) ?? new Set();
}

function read(ctx: ModuleContext): Map<string, Set<number>> {
	const out = new Map<string, Set<number>>();
	const add = (name: string, params: readonly B.Node[]): void => {
		const property = ACCESSOR.exec(name)?.[1]?.toLowerCase();
		if (!property) return;
		const refs = out.get(property) ?? new Set<number>();
		out.set(property, refs);
		params.forEach((p, i) => {
			const inner = p.type === 'AssignmentPattern' ? p.left : p;
			if (inner.type === 'Identifier' && annotated(inner, ctx).ref) refs.add(i);
		});
	};
	for (const s of ctx.info.source.program?.body ?? []) {
		const d = s.type === 'ExportNamedDeclaration' && s.declaration ? s.declaration : s;
		if (d.type === 'FunctionDeclaration' && d.id) add(d.id.name, d.params);
		if (d.type !== 'ClassDeclaration') continue;
		for (const m of d.body.body)
			if (m.type === 'ClassMethod' && m.key.type === 'Identifier') add(m.key.name, m.params);
	}
	return out;
}
