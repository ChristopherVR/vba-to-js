// A priority queue and tasks with dependencies, retries and a finally in the loop.
class PriorityQueue<T> {
	private heap: { at: number; seq: number; value: T }[] = [];
	private seq = 0;
	get size() {
		return this.heap.length;
	}
	push(at: number, value: T): void {
		this.heap.push({ at, seq: this.seq++, value });
		let i = this.heap.length - 1;
		while (i > 0) {
			const p = (i - 1) >> 1;
			if (!this.less(i, p)) break;
			[this.heap[i], this.heap[p]] = [this.heap[p]!, this.heap[i]!];
			i = p;
		}
	}
	pop(): { at: number; value: T } | undefined {
		const top = this.heap[0];
		const last = this.heap.pop();
		if (!top || !last) return undefined;
		if (this.heap.length) {
			this.heap[0] = last;
			for (let i = 0; ;) {
				let m = i;
				for (const c of [2 * i + 1, 2 * i + 2]) if (c < this.heap.length && this.less(c, m)) m = c;
				if (m === i) break;
				[this.heap[i], this.heap[m]] = [this.heap[m]!, this.heap[i]!];
				i = m;
			}
		}
		return top;
	}
	private less(a: number, b: number) {
		const x = this.heap[a]!,
			y = this.heap[b]!;
		return x.at < y.at || (x.at === y.at && x.seq < y.seq);
	}
}
interface Task {
	name: string;
	needs?: readonly string[];
	cost: number;
	run: (attempt: number) => Promise<string> | string;
}
class Scheduler {
	now = 0;
	readonly log: string[] = [];
	private readonly done = new Map<string, string>();
	private readonly queue = new PriorityQueue<{ task: Task; attempt: number }>();
	constructor(
		private readonly tasks: Task[],
		private readonly maxTries = 3,
	) {}
	private ready(): Task[] {
		return this.tasks.filter(
			(t) =>
				!this.done.has(t.name) &&
				!this.started.has(t.name) &&
				(t.needs ?? []).every((n) => this.done.has(n)),
		);
	}
	private readonly started = new Set<string>();
	private start(): void {
		for (const t of this.ready()) {
			this.started.add(t.name);
			this.queue.push(this.now + t.cost, { task: t, attempt: 1 });
		}
	}
	async run(): Promise<Map<string, string>> {
		this.start();
		let next;
		while ((next = this.queue.pop())) {
			this.now = next.at;
			const { task, attempt } = next.value;
			try {
				const result = await task.run(attempt);
				this.done.set(task.name, result);
				this.log.push(`${this.now} ${task.name} ok`);
			} catch (e) {
				const why = e instanceof Error ? e.message : String(e);
				if (attempt >= this.maxTries) {
					this.log.push(`${this.now} ${task.name} failed: ${why}`);
					continue;
				}
				this.log.push(`${this.now} ${task.name} retry ${attempt}: ${why}`);
				this.queue.push(this.now + 2 ** attempt, { task, attempt: attempt + 1 });
			} finally {
				this.start();
			}
		}
		return this.done;
	}
}
export async function main(): Promise<void> {
	const s = new Scheduler([
		{ name: 'build', needs: ['fetch', 'lint'], cost: 5, run: () => 'built' },
		{
			name: 'fetch',
			cost: 2,
			run: async (n) => {
				if (n < 3) throw new Error('timeout');
				return `v${n}`;
			},
		},
		{ name: 'lint', cost: 2, run: () => Promise.resolve('clean') },
		{
			name: 'deploy',
			needs: ['build'],
			cost: 1,
			run: (n) => {
				throw `no access ${n}`;
			},
		},
		{ name: 'notify', needs: ['deploy'], cost: 1, run: () => 'sent' },
	]);
	const done = await s.run();
	s.log.forEach((l) => console.log(l));
	console.log([...done].map(([k, v]) => k + '=' + v).join(';'), s.now, done.size);
	const q = new PriorityQueue<string>();
	for (const [i, w] of ['d', 'a', 'c', 'b', 'e'].entries()) q.push((i * 7) % 4, w);
	const order: string[] = [];
	while (q.size) order.push(q.pop()!.value);
	console.log(order);
}
