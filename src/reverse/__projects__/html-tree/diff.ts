import type { Node } from './html';
export type Patch =
	| { at: number[]; type: 'replace' | 'text'; to: string }
	| { at: number[]; type: 'props'; set: Record<string, unknown>; gone: string[] }
	| { at: number[]; type: 'add' | 'remove'; count: number };
export function diff(a: Node | string, b: Node | string, at: number[] = []): Patch[] {
	if (typeof a === 'string' || typeof b === 'string')
		return a === b
			? []
			: [
					{
						at,
						type: typeof a === typeof b ? 'text' : 'replace',
						to: typeof b === 'string' ? b : b.tag,
					},
				];
	if (a.tag !== b.tag) return [{ at, type: 'replace', to: b.tag }];
	const out: Patch[] = [];
	const set = Object.fromEntries(Object.entries(b.props).filter(([k, v]) => a.props[k] !== v));
	const gone = Object.keys(a.props).filter((k) => !(k in b.props));
	if (Object.keys(set).length || gone.length) out.push({ at, type: 'props', set, gone });
	const n = Math.min(a.children.length, b.children.length);
	for (let i = 0; i < n; i++) out.push(...diff(a.children[i]!, b.children[i]!, [...at, i]));
	const more = b.children.length - a.children.length;
	if (more) out.push({ at, type: more > 0 ? 'add' : 'remove', count: Math.abs(more) });
	return out;
}
