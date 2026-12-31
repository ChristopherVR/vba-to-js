// Callbacks without annotations, whose types come from where they stand.
type OnMap = (s: ReadonlyMap<string, number>) => void;
function withMap(l: OnMap): void {
	l(new Map([['a', 1]]));
}
function part1(): void {
	withMap((s) => {
		console.log(s.size, s.has('a'), [...s.keys()].join());
	});
	const g: OnMap = (m) => {
		console.log(m.get('a'));
	};
	g(new Map([['a', 7]]));
}
type Handler = (q: Map<string, string>, xs: number[]) => string;
interface Route {
	path: string;
	run: Handler;
}
const routes: Route[] = [
	{ path: '/a', run: (q, xs) => (q.get('x') ?? 'none') + xs.length },
	{ path: '/b', run: (q) => String(q.size) },
];
const table: Record<string, Handler> = { z: (q, xs) => xs.map((x) => x * 2).join() + q.has('x') };
function make(): Handler {
	return (q, xs) => q.size + ':' + xs.at(-1);
}
function part2(): void {
	const q = new Map([['x', '1']]);
	for (const r of routes) console.log(r.path, r.run(q, [1, 2]));
	console.log(table.z!(q, [3, 4]), make()(q, [5, 6]));
}
class Bus<E extends Record<string, unknown>> {
	private hs = new Map<keyof E, ((p: any) => void)[]>();
	on<K extends keyof E>(k: K, f: (p: E[K]) => void): void {
		this.hs.set(k, [...(this.hs.get(k) ?? []), f]);
	}
	emit<K extends keyof E>(k: K, p: E[K]): void {
		for (const h of this.hs.get(k) ?? []) h(p);
	}
}
interface Ev extends Record<string, unknown> {
	add: { id: number; at: Map<string, number> };
	end: string;
}
function part3(): void {
	const b = new Bus<Ev>();
	b.on('add', (p) => {
		console.log(p.id, p.at.size);
	});
	b.on('end', (s) => {
		console.log(s.toUpperCase());
	});
	b.emit('add', { id: 3, at: new Map([['q', 1]]) });
	b.emit('end', 'bye');
}
class Counter {
	constructor(readonly f: (m: Map<string, number>) => number) {}
}
class Checker {
	cb: (s: Set<number>) => boolean = (s) => s.has(1);
}
function part4(): void {
	console.log(new Counter((m) => m.size).f(new Map([['a', 1]])));
	const d = new Checker();
	console.log(d.cb(new Set([1])));
	d.cb = (s) => s.size > 3;
	console.log(d.cb(new Set([1])));
}
const later = (k: string, cb?: (e: Error | null, r?: Map<string, number>) => void): void => {
	if (cb) cb(null, new Map([[k, 2]]));
};
function part5(): void {
	later('a', (e, r) => {
		console.log(e, r?.size, r?.get('a'));
	});
	later('b');
}
function part6(): void {
	const t: { a?: string[]; m?: [string, number][] } = {};
	console.log(
		new Set(t.a).size,
		new Map(t.m).size,
		new Set<number>(undefined).size,
		new Map(null).size,
	);
	t.a = ['x', 'x'];
	console.log(new Set(t.a).size);
}
class Place {
	constructor(readonly x: number) {}
}
class Holder {
	private v: any = null;
	get value(): any {
		return this.v;
	}
	set value(v: any) {
		this.v = v;
	}
}
const same = (a: any, b: any): boolean => a === b;
const other = (a: unknown, b: unknown): boolean => a !== b;
function part7(): void {
	const b = new Holder();
	const p = new Place(3);
	b.value = p;
	console.log(b.value.x);
	b.value = 5;
	console.log(b.value);
	b.value = p;
	console.log(
		same(b.value, p),
		same(p, new Place(3)),
		same(1, 1),
		same('a', 1),
		other(p, p),
		b.value === p,
	);
	const u: any = p;
	b.value = u;
	console.log(b.value.x);
}
export function main(): void {
	part1();
	part2();
	part3();
	part4();
	part5();
	part6();
	part7();
}
