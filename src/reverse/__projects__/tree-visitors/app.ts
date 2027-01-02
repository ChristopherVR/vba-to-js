import { Tree } from './tree';
import { Order, type Node } from './types';
const n = (id: string, data: number, ...children: Node<number>[]): Node<number> => ({
	id,
	data,
	children,
});
export function main(): void {
	const t = new Tree(n('r', 1, n('a', 2, n('a1', 3), n('a2', 4)), n('b', 5, n('b1', 6))));
	const ids = (o?: Order) => [...t.walk(o)].map((x) => x.id).join(' ');
	console.log(ids(), '|', ids(Order.Post), '|', t.leaves, t.path('a2'));
	console.log(t.visit<number>({ leave: (x, rs) => x.data + rs.reduce((p, q) => p + q, 0) }));
	const lines: string[] = [];
	t.visit({
		enter(x, d) {
			lines.push('  '.repeat(d) + x.id);
			return x.id !== 'a';
		},
	});
	console.log(lines.join('\n'));
	t.move('a1', 'b', 0);
	console.log(ids(), t.path('a1'));
	for (const [x, y] of [
		['r', 'a'],
		['b', 'b1'],
		['zz', 'a'],
	] as const)
		try {
			t.move(x, y);
		} catch (e) {
			console.log((e as Error).name, (e as Error).message);
		}
	try {
		new Tree(n('x', 1, n('x', 2)));
	} catch (e) {
		console.log((e as Error).message);
	}
}
