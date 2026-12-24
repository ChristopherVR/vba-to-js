// Parts of objects that may be missing, null or undefined.
interface Node2 { id: string; next?: Node2; prev: Node2 | null; data: { v: number } | undefined }
class Repo {
	items = new Map<string, Node2>();
	last: Node2 | undefined;
	find(id: string): Node2 | undefined { return this.items.get(id); }
	latest() { return this.last; }
	add(id: string, next?: Node2) { const n: Node2 = { id, prev: null, data: { v: id.length } }; if (next) n.next = next; this.items.set(id, n); this.last = n; return n; }
}
function pick(all: Node2[], id: string): Node2 | null { for (const n of all) if (n.id === id) return n; return null; }
function label(n: Node2 | undefined): string { return n ? n.id : 'none'; }
const opts = (o?: { a?: { b: number } }) => o?.a?.b ?? -1;
export function main(): void {
	const r = new Repo();
	console.log(r.latest() === undefined, label(r.find('x')), label(undefined));
	const a = r.add('a'); const bb = r.add('bb', a);
	console.log(bb.next?.id ?? '-', a.next?.id ?? '-', a.next === undefined, a.prev === null, bb.next === a, r.find('a') === a, r.find('zz') === undefined);
	console.log(label(r.find('bb')), label(r.items.get('q')), label(bb.next), label(a.next), r.latest()!.id, r.latest()!.next!.data!.v);
	const f = r.find('zz'); if (!f) console.log('no'); const g = r.items.get('a'); if (g) { g.data = { v: 50 }; console.log(a.data?.v); }
	a.data = undefined as { v: number } | undefined; console.log(a.data?.v ?? 'u', a.data === undefined);
	const p = pick([a, bb], 'bb'); console.log(p?.id, pick([a], 'n') === null, pick([a, bb], 'a')?.id);
	let cur: Node2 | undefined = bb; let n = 0; while (cur) { n++; cur = cur.next; } console.log(n);
	console.log(opts(), opts({}), opts({ a: { b: 4 } }));
	const maybe = r.items.get('zz') ?? { id: 'dflt', prev: null, data: { v: 0 } }; console.log(maybe.id, maybe.data!.v);
	const st: { sel: Node2 | null; map: Record<string, Node2> } = { sel: null, map: {} };
	console.log(st.sel === null, st.map['a'] === undefined); st.sel = a; st.map['a'] = a; st.map.a!.id = 'A2'; console.log(st.sel.id, a.id, 'a' in st.map);
	st.sel = null; console.log(st.sel === null, st.sel ? 'y' : 'n'); delete st.map['a']; console.log(Object.keys(st.map).length);
	const { next, data = { v: 9 } } = a; console.log(next === undefined, data.v);
	const found = [a, bb].find((x) => x.id === 'nope'); console.log(found === undefined, found?.id ?? 'nf');
	const t: [string, { z: number }] = ['q', { z: 3 }]; const [k, { z }] = t; console.log(k, z, t[1].z);
	const cfg = Object.assign({}, { deep: { on: true } }, { more: { m: 1 } }); console.log(cfg.deep.on, cfg.more.m);
	const e: { [k: string]: { c: number[] } } = {}; for (const w of 'x y x'.split(' ')) { if (!e[w]) e[w] = { c: [] }; e[w]!.c.push(1); } console.log(e['x']!.c.length, Object.entries(e).map(([q, v]) => q + v.c.length).join());
	const u: unknown = { a: { q: 1 } }; console.log((u as { a: { q: number } }).a.q);
	const s = new Set([{ id: 1 }, { id: 2 }]); for (const x of s) console.log(x.id);
	const by = new Map([['k', { d: { e: 1 } }]]); by.get('k')!.d.e++; console.log(by.get('k')!.d.e, [...by.values()][0]!.d.e, [...by.entries()].map(([q, w]) => q + w.d.e).join());
	try { const z2: any = undefined; console.log(z2.a.b); } catch { console.log('threw'); }
}
