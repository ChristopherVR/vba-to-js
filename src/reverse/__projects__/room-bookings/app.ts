// Interval booking with a priority queue
type Slot = readonly [start: number, end: number];
interface Booking {
	readonly id: string;
	slot: Slot;
	tags?: ReadonlySet<string>;
}
class Heap<T> {
	private a: T[] = [];
	constructor(private readonly less: (x: T, y: T) => boolean) {}
	get size(): number {
		return this.a.length;
	}
	push(...xs: T[]): this {
		for (const x of xs) {
			this.a.push(x);
			let i = this.a.length - 1;
			while (i > 0) {
				const p = (i - 1) >> 1;
				if (!this.less(this.a[i]!, this.a[p]!)) break;
				[this.a[i], this.a[p]] = [this.a[p]!, this.a[i]!];
				i = p;
			}
		}
		return this;
	}
	pop(): T | undefined {
		const top = this.a[0];
		const last = this.a.pop();
		if (this.a.length && last !== undefined) {
			this.a[0] = last;
			let i = 0;
			for (;;) {
				const l = 2 * i + 1,
					r = l + 1;
				let m = i;
				if (l < this.a.length && this.less(this.a[l]!, this.a[m]!)) m = l;
				if (r < this.a.length && this.less(this.a[r]!, this.a[m]!)) m = r;
				if (m === i) break;
				const t = this.a[i]!;
				this.a[i] = this.a[m]!;
				this.a[m] = t;
				i = m;
			}
		}
		return top;
	}
	*drain(): IterableIterator<T> {
		for (let x = this.pop(); x !== undefined; x = this.pop()) yield x;
	}
}
const overlaps = ([a, b]: Slot, [c, d]: Slot): boolean => a < d && c < b;
const clock = (m: number): string =>
	`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
function rooms(bs: readonly Booking[]): Map<number, string[]> {
	const out = new Map<number, string[]>();
	const free = new Heap<number>((x, y) => x < y);
	const busy = new Heap<{ end: number; room: number }>(
		(x, y) => x.end < y.end || (x.end === y.end && x.room < y.room),
	);
	let next = 1;
	for (const b of [...bs].sort((x, y) => x.slot[0] - y.slot[0] || x.id.localeCompare(y.id))) {
		let top: { end: number; room: number } | undefined;
		while ((top = busy.pop()) && top.end <= b.slot[0]) free.push(top.room);
		if (top) busy.push(top);
		const room = free.pop() ?? next++;
		busy.push({ end: b.slot[1], room });
		const list = out.get(room);
		if (list) list.push(b.id);
		else out.set(room, [b.id]);
	}
	return out;
}
export function main(): void {
	const bs: Booking[] = [
		{ id: 'a', slot: [540, 600] },
		{ id: 'b', slot: [570, 630], tags: new Set(['vip', 'av']) },
		{ id: 'c', slot: [600, 660] },
		{ id: 'd', slot: [615, 700], tags: new Set() },
		{ id: 'e', slot: [630, 640] },
	];
	for (const [r, ids] of rooms(bs)) console.log(r, ids.join('+'));
	console.log(
		bs.flatMap((x, i) =>
			bs
				.slice(i + 1)
				.filter((y) => overlaps(x.slot, y.slot))
				.map((y) => x.id + y.id),
		),
	);
	console.log(
		bs
			.map(
				({ slot: [s, e], tags }) =>
					`${clock(s)}-${clock(e)}${tags?.size ? ` (${[...tags].sort().join()})` : ''}`,
			)
			.join('; '),
	);
	const h = new Heap<string>(
		(x, y) => x.length < y.length || (x.length === y.length && x < y),
	).push('pear', 'fig', 'apple', 'kiwi');
	console.log(h.size, [...h.drain()], h.size);
	bs[0]!.slot = [0, 1];
	console.log(bs.find((b) => b.tags?.has('av'))?.id, bs[0]);
}
