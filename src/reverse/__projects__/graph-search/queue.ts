export type Compare<T> = (a: T, b: T) => number;
export class Heap<T> {
	private items: T[] = [];
	constructor(
		private readonly compare: Compare<T>,
		from: Iterable<T> = [],
	) {
		for (const x of from) this.push(x);
	}
	get size() {
		return this.items.length;
	}
	push(x: T): number {
		let i = this.items.push(x) - 1;
		while (i > 0) {
			const p = (i - 1) >> 1;
			if (this.compare(this.items[i]!, this.items[p]!) >= 0) break;
			[this.items[i], this.items[p]] = [this.items[p]!, this.items[i]!];
			i = p;
		}
		return this.size;
	}
	pop(): T | undefined {
		const top = this.items[0];
		const last = this.items.pop();
		if (this.items.length && last !== undefined) {
			this.items[0] = last;
			let i = 0;
			for (;;) {
				const l = 2 * i + 1,
					r = l + 1;
				let m = i;
				if (l < this.size && this.compare(this.items[l]!, this.items[m]!) < 0) m = l;
				if (r < this.size && this.compare(this.items[r]!, this.items[m]!) < 0) m = r;
				if (m === i) break;
				[this.items[i], this.items[m]] = [this.items[m]!, this.items[i]!];
				i = m;
			}
		}
		return top;
	}
	*drain(): IterableIterator<T> {
		let x: T | undefined;
		while ((x = this.pop()) !== undefined) yield x;
	}
}
