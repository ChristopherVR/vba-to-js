// An array under several names, changed through one and read through another.
class Stack { items: number[] = []; log: number[][] = []; push(n: number) { const xs = this.items; xs.push(n); } all() { return this.items; } snap() { this.log.push(this.items); this.items = []; } }
interface O { list: number[]; deep: { xs: number[] }; m: Map<string, number[]> }
function add(xs: number[], v: number): void { xs.push(v); }
function both(o: O): number { const a = o.list; a.push(1); return o.list.length; }
const shared: number[] = [];
function reg(): number { const s = shared; s.push(4); return shared.length; }
export function main(): void {
	const o: O = { list: [1, 2], deep: { xs: [1] }, m: new Map() };
	const xs = o.list; xs.push(3); console.log(o.list.join(), xs.join());
	o.list.push(4); console.log(xs.join());
	const ys = xs; ys[0] = 9; console.log(xs.join(), o.list.join());
	const d = o.deep; const z = d.xs; z.push(2); console.log(o.deep.xs.join());
	add(o.list, 5); console.log(o.list.join()); console.log(xs.length);
	console.log(both(o)); console.log(o.list.join());
	o.m.set('k', []); const k = o.m.get('k')!; k.push(1); console.log(o.m.get('k')!.length);
	const s = new Stack(); s.push(1); s.push(2); console.log(s.items.join()); s.all().push(3); console.log(s.items.join());
	s.snap(); s.push(7); console.log(s.log.map((l) => l.join('+')).join(), s.items.join());
	const grid = [[1], [2]]; for (const row of grid) row.push(0); console.log(grid.map((r) => r.join('+')).join());
	grid.forEach((r) => r.push(5)); console.log(grid.map((r) => r.join('+')).join());
	const r0 = grid[0]!; r0[0] = 100; console.log(grid[0]!.join());
	for (const [key, list] of o.m) { list.push(key.length); } console.log(o.m.get('k')!.join());
	for (const list of o.m.values()) list.push(8); console.log(o.m.get('k')!.join());
	const groups: number[][] = []; let cur: number[] | null = null;
	for (let i = 0; i < 5; i++) { if (!cur || i % 2 === 0) { cur = []; groups.push(cur); } cur.push(i); }
	console.log(groups.map((g) => g.join('+')).join());
	const f = (n: number) => { xs.push(n); }; f(1); console.log(o.list.join());
	console.log(reg(), shared.join());
	const last = xs.pop(); console.log(last, o.list.length);
	const same = [xs, xs]; same[0]!.push(6); console.log(same[1]!.length, xs.length);
	const h = { a: xs, b: { c: xs } }; h.a.push(2); console.log(h.b.c.length, xs.length, o.list.length);
	const by: Record<string, number[]> = {}; for (const w of ['a', 'b', 'a']) { const arr = by[w] ?? []; arr.push(w.length); by[w] = arr; } console.log(by['a']!.length);
	const by2: Record<string, number[]> = {}; for (const w of ['a', 'b', 'a']) { let arr = by2[w]; if (!arr) { arr = []; by2[w] = arr; } arr.push(1); } console.log(by2['a']!.length, by2['b']!.length);
}
