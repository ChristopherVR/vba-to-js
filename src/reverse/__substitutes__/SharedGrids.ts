// A graph of nodes whose child lists are shared between an index and the nodes, and a grid.
interface TreeNode {
	id: string;
	children: TreeNode[];
}
function build(pairs: [string, string][]): Map<string, TreeNode[]> {
	const kids = new Map<string, TreeNode[]>();
	const node = (id: string): TreeNode => {
		let list = kids.get(id);
		if (!list) {
			list = [];
			kids.set(id, list);
		}
		return { id, children: list };
	};
	for (const [parent, child] of pairs) {
		const p = node(parent);
		p.children.push(node(child));
	}
	return kids;
}
const depth = (n: TreeNode): number => 1 + n.children.reduce((m, c) => Math.max(m, depth(c)), 0);
class Grid {
	private cells: string[][];
	private readonly listeners: ((row: string[]) => void)[] = [];
	constructor(w: number, h: number) {
		this.cells = Array.from({ length: h }, () => Array<string>(w).fill('.'));
	}
	row(y: number): string[] {
		return this.cells[y]!;
	}
	watch(f: (row: string[]) => void): () => void {
		this.listeners.push(f);
		return () => {
			this.listeners.splice(this.listeners.indexOf(f), 1);
		};
	}
	set(x: number, y: number, c: string): void {
		this.row(y)[x] = c;
		for (const f of this.listeners) f(this.row(y));
	}
	toString(): string {
		return this.cells.map((r) => r.join('')).join('/');
	}
}
export function main(): void {
	const kids = build([
		['a', 'b'],
		['a', 'c'],
		['b', 'd'],
		['d', 'e'],
	]);
	console.log([...kids.keys()].join(), depth({ id: 'root', children: kids.get('a')! }));
	kids.get('e')!.push({ id: 'f', children: [] });
	console.log(
		depth({ id: 'root', children: kids.get('a')! }),
		kids.get('d')!.map((n) => n.id),
	);
	const g = new Grid(4, 3);
	const kept = g.row(1);
	const stop = g.watch((r) => {
		console.log(r.join('|'));
		if (r[0] === 'x') r[3] = 'y';
	});
	g.set(0, 1, 'x');
	kept[2] = 'k';
	g.set(1, 0, 'z');
	stop();
	g.set(3, 2, 'q');
	console.log(String(g), kept);
	const history: string[][] = [];
	let current: string[] = [];
	const begin = (): string[] => {
		current = [];
		history.push(current);
		return current;
	};
	const h1 = begin();
	h1.push('one');
	current.push('two');
	begin().push('three');
	console.log(
		history,
		history.map((h) => h.length),
		JSON.stringify(history),
	);
}
