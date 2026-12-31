// How the target of a store with indices is declared.
import type { StaticType } from 'vba-interpreter/semantic';
import type { ExpressionTranslator } from './expressions';

/**
 * How the target is declared, which decides the error of a store into a Collection: `Object` is the
 * usual case, and only an error handler can tell.
 */
export function reachedMark(x: ExpressionTranslator, type: StaticType): 'Item' | 'Variant' | '' {
	if (x.ctx.module.basic || !x.proc?.jumps.trapsErrors) return '';
	if (type.kind === 'variant') return x.ctx.facts.usesCollections ? 'Variant' : '';
	return type.kind === 'object' && type.className?.toLowerCase() === 'collection' ? 'Item' : '';
}
