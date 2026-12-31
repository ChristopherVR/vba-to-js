// A dependency graph with adjacency lists kept in two maps, a scheduler and a history of queues.
type Graph = { out: Map<string, string[]>; into: Map<string, string[]> };
function graph(edges: string): Graph {
	const g: Graph = { out: new Map(), into: new Map() };
	const list = (m: Map<string, string[]>, k: string): string[] => {
		const have = m.get(k);
		if (have) return have;
		const made: string[] = [];
		m.set(k, made);
		return made;
	};
	for (const e of edges.split(' ')) {
		const [a, b] = e.split('>') as [string, string];
		list(g.out, a).push(b);
		list(g.into, b).push(a);
		list(g.out, b);
		list(g.into, a);
	}
	return g;
}
function order(g: Graph): string[] {
	const done: string[] = [];
	const ready: string[] = [];
	const waits = new Map<string, number>();
	for (const [k, from] of g.into) {
		waits.set(k, from.length);
		if (!from.length) ready.push(k);
	}
	const take = () => {
		ready.sort();
		return ready.shift();
	};
	for (let n = take(); n !== undefined; n = take()) {
		done.push(n);
		for (const m of g.out.get(n) ?? []) {
			const w = waits.get(m)! - 1;
			waits.set(m, w);
			if (w === 0) ready.push(m);
		}
	}
	return done;
}
class Queue<T> {
	private items: T[] = [];
	private readonly log: T[][] = [];
	push(...x: T[]): this {
		this.items.push(...x);
		return this;
	}
	mark(): T[] {
		this.log.push(this.items);
		return this.items;
	}
	cut(): void {
		this.items = [];
	}
	get marks(): T[][] {
		return this.log;
	}
}
export function main(): void {
	const g = graph('a>b a>c b>d c>d d>e');
	console.log(order(g), [...g.out].map(([k, v]) => k + v.length).join());
	const same = g.out.get('a')!;
	same.push('z');
	console.log(g.out.get('a'), g.into.get('d'));
	const q = new Queue<number>().push(1, 2);
	const m = q.mark();
	q.push(3);
	q.cut();
	q.push(4);
	q.mark();
	m.push(9);
	console.log(q.marks, q.marks[0] === m, JSON.stringify(q.marks));
	q.marks[1]!.length = 0;
	console.log(q.marks.flat(), q.mark().length);
}
