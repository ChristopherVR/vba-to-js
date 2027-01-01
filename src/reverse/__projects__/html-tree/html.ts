export type Child = Node | string | number | false | null | undefined | Child[];
export interface Node {
	tag: string;
	props: Props;
	children: (Node | string)[];
}
export type Props = Record<string, string | number | boolean | undefined>;
const VOID = new Set(['br', 'img', 'input']);
const flat = (c: Child): (Node | string)[] =>
	Array.isArray(c)
		? c.flatMap(flat)
		: c === null || c === undefined || c === false
			? []
			: [typeof c === 'number' ? String(c) : c];
export const h = (
	tag: string | ((p: Props & { children: Child[] }) => Node),
	props: Props | null,
	...children: Child[]
): Node =>
	typeof tag === 'function'
		? tag({ ...props, children } as Props & { children: Child[] })
		: { tag, props: props ?? {}, children: children.flatMap(flat) };
export const escape = (s: string) =>
	s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
export function render(n: Node | string, depth?: number): string {
	if (typeof n === 'string') return escape(n);
	const attrs = Object.entries(n.props)
		.filter(([, v]) => v !== undefined && v !== false)
		.map(([k, v]) => (v === true ? ` ${k}` : ` ${k}="${escape(String(v))}"`))
		.join('');
	const open = `<${n.tag}${attrs}>`;
	if (VOID.has(n.tag)) return open;
	const nl =
		depth === undefined || n.children.every((c) => typeof c === 'string')
			? ''
			: `\n${'  '.repeat(depth + 1)}`;
	const inner = n.children
		.map((c) => nl + render(c, depth === undefined ? undefined : depth + 1))
		.join('');
	return `${open}${inner}${nl && nl.slice(0, -2)}</${n.tag}>`;
}
