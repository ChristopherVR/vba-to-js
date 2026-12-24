// Array parameters that get another array: the caller keeps its own, and sees the changes made to it
// before that, or where the parameter kept it (`l ?? []`, `c ? l : []`).

type Nums = number[];
let calls = 0;
class Pile {
	items: number[] = [];
	constructor(l: number[]) {
		if (l.length > 2) l = [5];
		l.push(6);
		this.items = l;
	}
	add(l: number[], v: number): number {
		l.push(v);
		return l.length;
	}
	twice(l: number[]): number {
		this.add(l, 1);
		l = l.filter((v) => v > 1);
		this.add(l, 2);
		return l.length;
	}
	private keep(l: Nums): void {
		l = l ?? [];
		this.add(l, 3);
	}
	all(l: number[]): string {
		this.keep(l);
		return l.join();
	}
}
function kept(l: number[] | undefined): number {
	l = l ?? [];
	l.push(1);
	return l.length;
}
function kept2(l?: Nums): number {
	l ??= [];
	l.push(1);
	return l.length;
}
function kept3(l: number[] | null): number {
	l = l || [8];
	l[0]!++;
	return l[0]!;
}
function choose(l: number[], c: boolean): string {
	l = c ? l : [];
	l.push(7);
	return l.join();
}
function choose2(l: number[], c: boolean): string {
	l = c ? [1] : l;
	l.unshift(7);
	return l.join();
}
function sorted(l: number[]): string {
	l = l.sort((a, b) => b - a);
	l.push(0);
	return l.join();
}
function loops(l: number[]): string {
	let out = '';
	while (l.length > 1) {
		out += l.pop();
		if (out.length === 3) l = [...l, 9];
		else if (l.length === 1) l = [4];
	}
	l.push(5);
	return out + l.join();
}
function drain(l: number[], limit: number): number {
	let t = 0,
		x: number | undefined;
	while ((x = l.shift()) !== undefined) {
		t += x;
		if (t > limit) {
			l = [1, 2];
			limit = 1000;
		}
	}
	return t;
}
function swap(l: number[], m: number[]): string {
	[l, m] = [m, l];
	return `${l.join()}/${m.join()}`;
}
function swapItems(l: number[]): void {
	[l[0], l[1]] = [l[1]!, l[0]!];
}
function rows(l: number[], all: number[][]): number {
	let t = 0;
	for (l of all) t += l.length;
	return t + l.length;
}
function first(l: number[], c: boolean): number {
	if (c) l = [3];
	if (l.pop() === 3) return 1;
	switch (l.length) {
		case 1:
			l.push(8);
			break;
		default:
			l = [];
			l.push(1);
	}
	return l.length;
}
function tail(l: number[], c: boolean): number {
	if (c) l = [1, 2];
	return l.push(4);
}
function each(l: number[], c: boolean): string {
	if (c) l = [];
	[7, 8].forEach((v) => l.push(v));
	for (const v of [1, 2]) l.push(v);
	return l.join();
}
function closed(l: number[]): string {
	const f = (): number => l.length;
	const n = f();
	l = [1, 2, 3, 4, 5];
	return `${n}${f()}`;
}
function after(l: number[]): string {
	l = l.slice();
	const f = (): number => l.push(1);
	f();
	f();
	return l.join();
}
function dflt(l: number[] = [1], n = 2): number {
	l.push(n);
	return l.length;
}
function dflt2(n: number, l = [1]): number {
	l.push(n);
	if (n > 5) l = [0];
	l.push(n);
	return l.length;
}
function cut(l: number[]): string {
	const c = l.length > 2;
	if (c) l = l.splice(1, 1);
	l.push(3);
	return l.join();
}
function expr(l: number[], c: boolean): string {
	const n = c && (l = [2]).length;
	l.push(6);
	return `${n}${l.join()}`;
}
function grid(g: number[][], c: boolean): string {
	if (c) g = [[1]];
	g[0]!.push(5);
	g[0]![0] = 3;
	return g.map((r) => r.join('-')).join();
}
function outer(l: number[], c: boolean): string {
	const inner = (k: number[]): number => {
		if (c) k = [];
		k.push(1);
		return k.length;
	};
	return `${inner(l)}${l.join()}`;
}
function tryIt(l: number[], c: boolean): string {
	try {
		if (c) l = [];
		l.push(1);
		if (calls++ >= 0) throw new Error('x');
	} catch {
		l.push(2);
	} finally {
		l.push(3);
	}
	return l.join();
}
function rest(...l: number[]): string {
	l = l.slice(1);
	l.push(1);
	return l.join();
}
export function main(): void {
	let a = [3, 1, 2];
	const p = new Pile(a);
	console.log(p.items.join(), a.join());
	const b = [1, 2];
	const p2 = new Pile(b);
	console.log(p2.items.length, b.join());
	console.log(p.twice(b), b.join(), p.all(b), b.join());
	console.log(
		kept(b),
		b.join(),
		kept2(b),
		b.join(),
		kept3(b),
		b.join(),
		kept(undefined),
		kept2(),
		kept3(null),
	);
	console.log(choose(b, true), b.join(), choose(b, false), b.join());
	console.log(choose2(b, true), b.join(), choose2(b, false), b.join());
	console.log(sorted(a), a.join());
	a = [1, 2, 3, 4, 5];
	console.log(loops(a), a.join());
	a = [1, 2, 3, 4, 5];
	console.log(drain(a, 4), a.join(), drain(a, 100), a.join());
	a = [1, 2, 3];
	console.log(swap(a, b), a.join(), b.join());
	swapItems(a);
	console.log(a.join(), rows(a, [[1], [2, 3]]), a.join());
	console.log(first(a, false), a.join(), first(a, true), a.join(), first(a, false), a.join());
	console.log(tail(a, true), a.join(), tail(a, false), a.join());
	console.log(each(a, true), a.join(), each(a, false), a.join());
	console.log(closed(a), a.join(), after(a), a.join());
	console.log(
		dflt(a),
		a.join(),
		dflt(),
		dflt(undefined, 5),
		dflt2(1, a),
		a.join(),
		dflt2(7, a),
		a.join(),
		dflt2(7),
	);
	let u: number[] | undefined;
	console.log(dflt(u), u === undefined);
	console.log(cut(a), a.join());
	console.log(expr(a, true), a.join(), expr(a, false), a.join());
	const g = [[1, 2], [3]];
	console.log(
		grid(g, true),
		g.map((r) => r.join('-')).join(),
		grid(g, false),
		g.map((r) => r.join('-')).join(),
	);
	console.log(outer(a, true), a.join(), outer(a, false), a.join());
	console.log(tryIt(a, true), a.join(), tryIt(a, false), a.join());
	console.log(rest(1, 2, 3), rest(...a), a.join());
}
