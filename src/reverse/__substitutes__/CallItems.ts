// Items of what a call gives, where the function has parameters that may be left out.
type T = { v: string; n: number; xs: number[]; in: { w: string } };
const top = (): T => ({ v: 'a', n: 1, xs: [4], in: { w: 'W' } });
function get(k?: string): T {
	return { v: k ?? 'none', n: 2, xs: [5, 6], in: { w: k ?? 'nil' } };
}
function list(from = 0): number[] {
	return [from, from + 1, from + 2];
}
function rows(n = 2): T[] {
	return Array.from({ length: n }, (_, i) => get(`r${i}`));
}
const store = get('s');
function shared(k?: string): T {
	return k ? get(k) : store;
}
function table(k?: string): Map<string, number> {
	return new Map([[k ?? 'x', 1]]);
}
function text(s = 'hey'): string {
	return s;
}
class C {
	take(k?: string): T {
		return get(k);
	}
	get cur(): T {
		return get('cur');
	}
	list(from = 1): number[] {
		return list(from);
	}
	run(): string {
		const { v } = this.take();
		return this.take().v + this.cur.v + this.take().xs[0] + v + this.list()[1] + this.take().in.w;
	}
}
export function main(): void {
	const c = new C();
	console.log(c.run(), c.take().v, c.cur.v, get().v, top().v, get().xs[1], c.take().xs.length);
	let n = 0;
	n += get().n;
	console.log(n, get().n === 2, typeof c.take().v);
	for (const x of c.take().xs) console.log(x);
	console.log(
		list()[1],
		c.list()[2],
		rows()[1]!.v,
		rows()[0]!.in.w,
		get().in.w,
		top().in.w,
		get()['v'],
		table().get('x'),
		table().size,
		text()[1],
		text().length,
	);
	const k = 'v';
	console.log(get()[k], [3, 1, 2].filter((x) => x > 1)[0], [1, 2].map((x) => ({ v: x }))[1]!.v);
	shared().v = 'new';
	shared().xs[0] = 9;
	shared().n++;
	shared()[k] += '!';
	console.log(store.v, store.n, store.xs[0]);
	const late: any = c;
	console.log(late.take().v, late.list()[0]);
}
