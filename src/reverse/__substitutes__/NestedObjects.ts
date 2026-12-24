// Members of objects in objects: from literals, types, functions, fields, callbacks and patterns.
interface Inner { name: string; n: number; tags: string[] }
type Pair = { first: Inner; second?: Inner };
interface Tree { value: Inner; kids: Tree[] }
interface Page<T> { items: T[]; next: T | undefined; meta: { total: number } }
const config = { db: { host: 'h', port: { main: 1, alt: 2 } }, users: [{ inner: { name: 'u0' } }, { inner: { name: 'u1' } }] };
const make = (name: string, n: number): Inner => ({ name, n, tags: [name + '1', name + '2'] });
function plain(n: number) { return { at: { x: n, y: { z: n * 2 } }, list: [{ v: { w: n } }] }; }
class Holder {
	state = { pos: { x: 1, y: 2 }, log: [] as Inner[] };
	by: Map<string, Inner> = new Map();
	opt?: Pair;
	move(d: number): void { this.state.pos.x += d; this.state.log.push(make('m' + d, d)); }
	get pos() { return this.state.pos; }
}
function sum(t: Tree): number { let s = t.value.n; for (const k of t.kids) s += sum(k); return s; }
function first<T>(p: Page<T>): T { return p.items[0]!; }
function show({ first: { name, tags }, second }: Pair): string { return name + tags.length + (second?.name ?? '-'); }
export function main(): void {
	config.db.port.main = 5; config.db.port.alt++;
	console.log(config.db.port.main, config.db.port.alt, config.users[1]!.inner.name, config.users.map((x) => x.inner.name).join());
	const p = plain(3);
	p.at.y.z += 1;
	console.log(p.at.x, p.at.y.z, p.list[0]!.v.w, plain(4).at.y.z);
	const h = new Holder();
	h.move(2); h.move(3);
	h.state.pos.y = 9;
	console.log(h.state.pos.x, h.pos.y, h.state.log[1]!.name, h.state.log.length, h.state.log.map((l) => l.tags[0]).join());
	h.by.set('a', make('A', 1));
	h.by.get('a')!.n = 4;
	console.log(h.by.get('a')!.n, h.by.get('a')!.tags[1]);
	for (const [k, v] of h.by) console.log(k, v.name, v.tags.length);
	for (const v of h.by.values()) console.log(v.n);
	h.by.forEach((v, k) => { console.log(k, v.name); });
	h.opt = { first: make('f', 1) };
	console.log(show(h.opt), h.opt.first.tags[0], h.opt.second?.name ?? 'none', show({ first: make('g', 1), second: make('s', 2) }));
	const tree: Tree = { value: make('t', 1), kids: [{ value: make('k', 2), kids: [] }, { value: make('k', 3), kids: [{ value: make('q', 4), kids: [] }] }] };
	console.log(sum(tree), tree.kids[1]!.kids[0]!.value.name);
	const page: Page<Inner> = { items: [make('i', 7), make('j', 8)], next: undefined, meta: { total: 2 } };
	console.log(first(page).name, page.items.filter((i) => i.n > 7).map((i) => i.name).join(), page.meta.total, page.next === undefined);
	const { db: { port }, users } = config;
	port.main = 11;
	console.log(config.db.port.main, users[0]!.inner.name);
	const { at: { y } } = p; y.z = 100; console.log(p.at.y.z);
	const names: string[] = [];
	users.forEach((u, i) => { names.push(u.inner.name + i); });
	console.log(names.join(), users.find((u) => u.inner.name === 'u1')?.inner.name, users.some((u) => u.inner.name === 'zz'));
	const total = page.items.reduce((s, i) => s + i.n, 0);
	const sorted = [...page.items].sort((a, b) => b.n - a.n);
	console.log(total, sorted[0]!.name, sorted.map(({ name, n }) => name + n).join());
	const grid = [[{ c: { d: 1 } }], [{ c: { d: 2 } }]];
	grid[1]![0]!.c.d = 6;
	console.log(grid[1]![0]!.c.d, grid.map((r) => r[0]!.c.d).join());
	const wrap = users.map((u, i) => ({ u, at: { i } }));
	console.log(wrap[1]!.at.i, wrap[1]!.u.inner.name);
	const e = Object.entries({ a: make('ea', 1), b: make('eb', 2) }).map(([k, v]) => k + v.name + v.n);
	console.log(e.join(), Object.values({ q: make('v', 5) })[0]!.name);
	const copy = { ...p, extra: { t: 1 } };
	copy.at.x = 77; copy.extra.t = 2;
	console.log(p.at.x, copy.extra.t, 'at' in copy);
	const rec: Record<string, { hits: number }> = {};
	for (const w of ['a', 'b', 'a']) { rec[w] ??= { hits: 0 }; rec[w]!.hits++; }
	console.log(rec['a']!.hits, rec.b!.hits, Object.keys(rec).join());
	const fns = { go: { run: (x: number) => x * 2 } };
	console.log(fns.go.run(4));
	const cond = p.at.x > 5 ? p.at : { x: 0, y: { z: 0 } };
	console.log(cond.y.z);
}
