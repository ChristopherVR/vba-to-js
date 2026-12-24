// `For Each v In list`, `v` a ByRef Variant parameter: Excel refuses to start the loop (error 13)
// when the caller gave a variable of another type, which only the run can tell.
import type { Expression, ForEachStatement } from 'vba-interpreter/lang';
import type { BoundProgram } from 'vba-interpreter/semantic';

type Loop = Pick<ForEachStatement, 'element'>;

export function takesLent(bound: BoundProgram, { element }: Loop): boolean {
	const b = element.kind === 'Name' ? bound.binding(element as Expression) : undefined;
	if (b?.kind !== 'param') return false;
	const { symbol } = b;
	return symbol.passing === 'ByRef' && symbol.type.kind === 'variant';
}
