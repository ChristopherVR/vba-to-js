// A heap, jobs with needs, intervals that meet, memo tables and bits.
class Heap<T> {
	private a: T[] = [];
	constructor(private less: (x: T, y: T) => boolean) {}
	get size(): number {
		return this.a.length;
	}
	push(v: T): void {
		const { a } = this;
		a.push(v);
		let i = a.length - 1;
		while (i > 0) {
			const p = (i - 1) >> 1;
			if (!this.less(a[i]!, a[p]!)) break;
			[a[i], a[p]] = [a[p]!, a[i]!];
			i = p;
		}
	}
	pop(): T | undefined {
		const { a } = this;
		if (!a.length) return undefined;
		const top = a[0];
		const last = a.pop()!;
		if (a.length) {
			a[0] = last;
			let i = 0;
			for (;;) {
				let m = i;
				const l = 2 * i + 1,
					r = l + 1;
				if (l < a.length && this.less(a[l]!, a[m]!)) m = l;
				if (r < a.length && this.less(a[r]!, a[m]!)) m = r;
				if (m === i) break;
				[a[i], a[m]] = [a[m]!, a[i]!];
				i = m;
			}
		}
		return top;
	}
}
interface Job {
	name: string;
	at: number;
	cost: number;
	needs: string[];
}
function schedule(
	jobs: Job[],
	workers: number,
): Map<string, [start: number, end: number, worker: number]> {
	const left = new Map(jobs.map((j) => [j.name, new Set(j.needs)] as const));
	const ready = new Heap<Job>((x, y) => x.at < y.at || (x.at === y.at && x.name < y.name));
	for (const j of jobs) if (!j.needs.length) ready.push(j);
	const free = Array<number>(workers).fill(0);
	const out = new Map<string, [number, number, number]>();
	while (ready.size) {
		const j = ready.pop()!;
		let w = 0;
		free.forEach((f, i) => {
			if (f < free[w]!) w = i;
		});
		const start = Math.max(free[w]!, j.at, ...j.needs.map((n) => out.get(n)![1]));
		free[w] = start + j.cost;
		out.set(j.name, [start, start + j.cost, w]);
		for (const k of jobs) {
			const need = left.get(k.name)!;
			if (need.delete(j.name) && !need.size) ready.push(k);
		}
	}
	return out;
}
const merge = (xs: [number, number][]): [number, number][] =>
	xs
		.slice()
		.sort((a, b) => a[0] - b[0])
		.reduce<[number, number][]>((out, [s, e]) => {
			const last = out.at(-1);
			if (last && s <= last[1]) last[1] = Math.max(last[1], e);
			else out.push([s, e]);
			return out;
		}, []);
const memo = <A extends unknown[], R>(f: (...a: A) => R): ((...a: A) => R) => {
	const m = new Map<string, R>();
	return (...a) => {
		const k = JSON.stringify(a);
		if (!m.has(k)) m.set(k, f(...a));
		return m.get(k)!;
	};
};
let runs = 0;
const paths: (r: number, c: number) => number = memo((r: number, c: number): number => {
	runs++;
	return r === 0 || c === 0 ? 1 : paths(r - 1, c) + paths(r, c - 1);
});
const knap = (items: { w: number; v: number }[], cap: number): number => {
	const best = Array.from({ length: cap + 1 }, () => 0);
	for (const { w, v } of items)
		for (let c = cap; c >= w; c--) best[c] = Math.max(best[c]!, best[c - w]! + v);
	return best[cap]!;
};
export function main(): void {
	const plan = schedule(
		[
			{ name: 'a', at: 0, cost: 3, needs: [] },
			{ name: 'b', at: 1, cost: 2, needs: [] },
			{ name: 'c', at: 0, cost: 4, needs: ['a', 'b'] },
			{ name: 'd', at: 0, cost: 1, needs: ['b'] },
		],
		2,
	);
	for (const [n, [s, e, w]] of plan) console.log(n, s, e, w);
	console.log(
		merge([
			[5, 8],
			[1, 3],
			[2, 4],
			[8, 9],
		]),
	);
	console.log(
		paths(6, 6),
		runs,
		knap(
			[
				{ w: 2, v: 3 },
				{ w: 3, v: 4 },
				{ w: 4, v: 5 },
			],
			6,
		),
	);
	let bits = 0;
	for (const n of [1, 5, 9]) bits |= 1 << n;
	console.log(bits, (bits >>> 5) & 1, bits.toString(2), ~bits & 0xff);
}
