// Changes to the items of records and to arrays inside them, and numbers that are not whole.
function groups(): void {
	const by: Record<string, string[]> = {};
	for (const w of ['apple', 'bat', 'ant', 'cow', 'arm']) {
		const k = w.charAt(0);
		if (!by[k]) by[k] = [];
		by[k]!.push(w);
		(by[k] ??= []).push('+');
	}
	by['a']!.sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
	by.a!.reverse();
	const n = by['a']!.pop();
	by['b']!.sort();
	console.log(JSON.stringify(by), n, by['c']!.length);
	const p = JSON.parse('{"x":{"l":[3,1,2]},"rows":[[2,1]]}');
	p.x.l.sort((a: number, b: number) => a - b);
	p.rows[0].sort((a: number, b: number) => a - b);
	p.rows[0].push(9);
	const last = p.x.l.pop();
	p.rows[0].splice(0, 1);
	console.log(JSON.stringify(p), last);
	const byId: Record<number, number[]> = {};
	byId[3] = [1]; byId[3]!.push(2); byId[3]![0] = 7;
	console.log(byId[3]!.join(), 3 in byId);
}

class Counter { n: Record<string, number> = {}; bump(k: string): void { this.n[k] = (this.n[k] ?? 0) + 1; this.n[k]!++; this.n[k]! += 10; } }
function counts(): void {
	const c: Record<string, number> = { a: 0 };
	for (const w of ['a', 'b', 'a']) { c[w] ??= 0; c[w]!++; c[w]! += 2; c[w]! -= 1; }
	c['a']! *= 3; c.a!--;
	const k = 'b';
	--c[k]!;
	console.log(JSON.stringify(c));
	const x = new Counter(); x.bump('q');
	console.log(JSON.stringify(x.n));
	const s: Record<string, string> = {};
	for (const w of ['x', 'y']) s[w] = (s[w] ?? '') + w, s[w]! += '!';
	console.log(JSON.stringify(s));
}

interface Data { tags?: number[]; m: { [k: string]: number[] } }
class Holder { data: Data = { tags: [1], m: {} }; all: Record<string, number[]> = {}; }
function casts(): void {
	const o: Data = { tags: [1, 2], m: { a: [1] } };
	(o.tags as number[])[0] = 5;
	(o as any).tags[1] = 6;
	o.tags![1]!++;
	((o.m) as any)['a'][0] = 9;
	const h = new Holder();
	h.data.tags![0] = 7;
	h.all['q'] = [1, 2]; h.all.q![1] = 3; h.all['q']!.push(4);
	const grid: number[][] = [[1, 2], [3, 4]];
	grid[1]![0] = 8; (grid[0] as number[])[1] = 7;
	const d = JSON.parse('{"g":[[1,2]],"h":{"x":[1]}}') as { g: number[][]; h: Record<string, number[]> };
	d.g[0]![1] = 5; (d.h as any).x[0] += 1; d.h['x']![2] = 4;
	console.log(JSON.stringify([o, h.data, h.all, grid, d]));
	const { h: hh } = d;
	hh.x![0] = 100;
	const list = d.g; list[0]![0] = 50;
	console.log(JSON.stringify(d.h), JSON.stringify(list));
}

class Board { items: number[] = [1, 2]; grid: number[][] = [[1], [2]]; own(): void { this.items[0] = 3; } }
function fields(): void {
	const k = new Board();
	k.items[0] = 9; k.items[1]!++;
	k.grid[1]![0] = 5; k.grid[0]!.push(6); k.items.push(4);
	const all = [k];
	all[0]!.items[1] = 6;
	console.log(k.items.join(), JSON.stringify(k.grid));
	k.own();
	console.log(k.items[0]);
}

function numbers(): void {
	const xs = [1, 2];
	xs.push(2.5);
	console.log(xs.map((x) => x * 2).join(), '\u{1F600}'.length, '\u{1F600}'.charCodeAt(0));
	const n = 5;
	let turns = 0;
	for (let i = 0; i < n / 2; i++) turns++;
	for (let i = 0.5; i < 2; i++) turns++;
	console.log(turns);
	const queue = ['a', 'b'];
	const next = (): string | undefined => queue.shift();
	for (let q = next(); q !== undefined; q = next()) console.log(q);
	const s = queue.length ? 'x' : undefined;
	console.log(s?.length === 0, s?.length ?? -1);
}
export function main(): void {
	groups();
	counts();
	casts();
	fields();
	numbers();
}
