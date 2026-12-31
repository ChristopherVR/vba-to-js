// Two workers that take jobs from one list and wait in between.
interface Job {
	name: string;
	cost: number;
	deps: string[];
}
class Heap<T> {
	constructor(
		private readonly less: (a: T, b: T) => boolean,
		private readonly data: T[] = [],
	) {}
	get size(): number {
		return this.data.length;
	}
	push(x: T): void {
		const d = this.data;
		d.push(x);
		let i = d.length - 1;
		while (i > 0) {
			const p = (i - 1) >> 1;
			if (!this.less(d[i]!, d[p]!)) break;
			[d[i], d[p]] = [d[p]!, d[i]!];
			i = p;
		}
	}
	pop(): T | undefined {
		const d = this.data;
		const top = d[0];
		const last = d.pop();
		if (!d.length || last === undefined) return top;
		d[0] = last;
		let i = 0;
		for (;;) {
			let m = i;
			for (const c of [2 * i + 1, 2 * i + 2]) if (c < d.length && this.less(d[c]!, d[m]!)) m = c;
			if (m === i) return top;
			[d[i], d[m]] = [d[m]!, d[i]!];
			i = m;
		}
	}
}
async function work(id: number, jobs: Job[], done: string[]): Promise<number> {
	let spent = 0;
	while (jobs.length) {
		const j = jobs.shift()!;
		await Promise.resolve();
		spent += j.cost;
		done.push(`${id}:${j.name}`);
	}
	return spent;
}
export async function main(): Promise<void> {
	const raw: number[] = [];
	const h = new Heap<number>((a, b) => a < b, raw);
	for (const n of [5, 3, 8, 1, 9, 2]) h.push(n);
	console.log(raw.length, h.size, raw[0]);
	const out: number[] = [];
	for (let x = h.pop(); x !== undefined; x = h.pop()) out.push(x);
	console.log(out, raw);
	const jobs: Job[] = ['a', 'b', 'c', 'd'].map((name, i) => ({ name, cost: i + 1, deps: [] }));
	const done: string[] = [];
	const spent = await Promise.all([work(1, jobs, done), work(2, jobs, done)]);
	console.log(spent, done.join(), jobs);
}
