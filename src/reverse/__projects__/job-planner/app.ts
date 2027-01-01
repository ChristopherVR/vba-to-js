// A scheduler of jobs with priorities, pauses and a report.
type Job = { id: string; cost: number; pri?: number; after?: string[] };
class Heap<T> {
	private a: T[] = [];
	constructor(private readonly less: (x: T, y: T) => boolean) {}
	get size() {
		return this.a.length;
	}
	push(v: T) {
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
		const top = a[0];
		const last = a.pop();
		if (a.length && last !== undefined) {
			a[0] = last;
			let i = 0;
			for (;;) {
				const l = 2 * i + 1,
					r = l + 1;
				let m = i;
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
function plan(jobs: Job[], workers: number) {
	const wait = new Map(jobs.map((j) => [j.id, new Set(j.after)]));
	const ready = new Heap<Job>((x, y) =>
		(x.pri ?? 0) !== (y.pri ?? 0) ? (x.pri ?? 0) > (y.pri ?? 0) : x.id < y.id,
	);
	for (const j of jobs) if (!j.after?.length) ready.push(j);
	const busy: { j: Job; end: number; w: number }[] = [];
	const out: string[] = [];
	const free = Array.from({ length: workers }, (_, i) => i);
	let now = 0;
	while (ready.size || busy.length) {
		while (ready.size && free.length) {
			const j = ready.pop()!;
			const w = free.shift()!;
			busy.push({ j, end: now + j.cost, w });
			out.push(now + ':' + j.id + '@' + w);
		}
		busy.sort((a, b) => a.end - b.end || a.w - b.w);
		const { j, end, w } = busy.shift()!;
		now = end;
		free.push(w);
		free.sort();
		wait.delete(j.id);
		for (const k of jobs) {
			const s = wait.get(k.id);
			if (s?.delete(j.id) && !s.size) ready.push(k);
		}
	}
	return { now, out, stuck: [...wait.keys()].filter((k) => wait.get(k)!.size) };
}
export function main(): void {
	console.log(
		plan(
			[
				{ id: 'a', cost: 3 },
				{ id: 'b', cost: 2, pri: 5 },
				{ id: 'c', cost: 1, after: ['a', 'b'] },
				{ id: 'd', cost: 4, after: ['b'], pri: 1 },
				{ id: 'e', cost: 1 },
				{ id: 'x', cost: 1, after: ['y'] },
				{ id: 'y', cost: 1, after: ['x'] },
			],
			2,
		),
	);
}
