// What console.log prints of arrays, objects, Maps, Sets, dates and objects of classes.
interface Item {
	id: number;
	name: string;
	tags?: string[];
}
class Point {
	constructor(
		readonly x: number,
		readonly y: number,
	) {}
	get len(): number {
		return this.x + this.y;
	}
}
class Account {
	private balance = 0;
	#pin = 4;
	owner: string;
	history: number[] = [];
	constructor(owner: string) {
		this.owner = owner;
	}
	add(n: number): this {
		this.balance += n;
		this.history.push(n);
		return this;
	}
	pin(): number {
		return this.#pin;
	}
}
class Savings extends Account {
	rate = 2;
	protected note = 'n';
}
enum Level {
	Low,
	High,
}
function lists(): void {
	const xs = [1, 2, 3];
	console.log(xs);
	console.log([], {}, [[]], [{}]);
	console.log('names', ['a', "it's", 'q"q'], xs.length, true, null, undefined);
	const items: Item[] = [
		{ id: 1, name: 'one', tags: ['x'] },
		{ id: 2, name: 'two' },
	];
	console.log(items);
	console.log(items[0], items[1]!.name);
	console.log(
		xs.map((n) => n * 2),
		xs.filter((n) => n > 5),
		items.map((i) => i.name),
	);
	console.log(Array.from({ length: 30 }, (_, i) => i * 7));
	console.log({ a: { b: { c: { d: 1 } } }, list: [[1, [2, [3]]]], 'x-y': null, u: undefined });
	const long = {
		title: 'a rather long title for this record',
		description: 'and a description that does not fit',
		n: 5,
	};
	console.log(long);
	const nested: number[][] = [
		[1, 2],
		[3, 4],
	];
	console.log(nested, Object.entries({ a: 1, b: 2 }), Object.keys(long));
	const t: [string, number] = ['k', 1];
	console.log(t, [true, false], [1.5, -2], ['two\nlines']);
}
function maps(): void {
	const m = new Map<string, number>([
		['a', 1],
		['b', 2],
	]);
	const s = new Set([3, 4]);
	console.log(m, s, new Map(), new Set<string>());
	const groups = new Map<string, Item[]>();
	groups.set('g', [{ id: 1, name: 'n' }]);
	console.log(groups);
	console.log([...m], [...m.keys()], [...s], Object.fromEntries(m));
	const counts: Record<string, number> = {};
	for (const w of ['x', 'y', 'x']) counts[w] = (counts[w] ?? 0) + 1;
	console.log(counts);
}
function objects(): void {
	const p = new Point(1, 2);
	console.log(p, [p], { p });
	console.log(p.len);
	const a = new Account('ann').add(5).add(7);
	console.log(a, a.pin());
	console.log([a]);
	const s = new Savings('sam');
	s.add(1);
	console.log(s);
	const d = new Date(Date.UTC(2024, 0, 2, 3, 4, 5));
	console.log(d, [d], { when: d });
	const any: unknown = [1, { k: 'v' }];
	console.log(any);
	const u: string | number = Math.max(1, 2) > 1 ? 'txt' : 3;
	console.log(u, Level.High, [Level.Low]);
	const big = 12n;
	console.log(big, [big]);
	const j = JSON.parse('{"a":[1,2,{"b":null}],"c":"t"}');
	console.log(j, j.a, j.c);
	const f = (o: object | null): void => console.log(o);
	f(null);
	f(p);
	f([1]);
}
class HttpError extends Error {
	constructor(
		readonly status: number,
		m: string,
	) {
		super(m);
		this.name = 'HttpError';
	}
}
function* gen(): Generator<number> {
	yield 1;
	yield 2;
}
function kinds(): void {
	const o = {
		a: 1,
		inc(n: number): number {
			return this.a + n;
		},
		get twice(): number {
			return this.a * 2;
		},
		f: (x: number): number => x,
	};
	console.log(o, o.inc(2), o.twice);
	const g = gen();
	console.log(g.next(), [g]);
	console.log(g);
	const cfg: { on: boolean; at?: Point; tags: Set<string> } = { on: true, tags: new Set(['q']) };
	console.log(cfg.on, cfg.at);
	cfg.at = new Point(3, 4);
	console.log(cfg.at, [cfg.at.x]);
	const counts = new Map<string, number>();
	counts.set('a', 2);
	console.log(counts.get('a'), counts.get('b'));
	const first = [3, 4].find((n) => n > 3);
	console.log(first);
	const rows = [
		['a', 'b'],
		['c', 'd'],
	];
	for (const row of rows) console.log(row);
	for (const [k, v] of Object.entries({ x: 1, y: 2 })) console.log(k, v);
	const err = new HttpError(404, 'gone');
	console.log(err.message, err.status, err.name);
	console.log(`${[1, 2]}`, 'sum: ' + [3, 4], String([5]), JSON.stringify({ a: [1] }));
}
function formats(): void {
	const n = 2.75;
	const who = 'ann';
	console.log('%s has %d (%i%%)', who, n, n, 'left', [1]);
	console.log('100%', 5);
	console.log('%cred', 'color: red');
	console.log('%s and %s', [1, 'a'], { a: 1 });
	console.log('%s', 'x', '%s');
}
export function main(): void {
	lists();
	maps();
	objects();
	kinds();
	formats();
}
