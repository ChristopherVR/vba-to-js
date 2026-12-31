// Lists that are empty and objects that may be missing, and calls that do more than give a list.
class Part {
	n = 1;
}
class Parts {
	private readonly parts = new Map<string, Part>();
	made(key: string): Part {
		let part = this.parts.get(key) as Part | undefined;
		if (!part) {
			part = new Part();
			this.parts.set(key, part);
		}
		return part;
	}
	has(key: string): string {
		const part = this.parts.get(key) as Part | undefined;
		return part === undefined ? 'none' : `some ${part.n}`;
	}
	find(key: string): Part | undefined {
		return this.parts.get(key) as Part | undefined;
	}
}
class Stack {
	constructor(private readonly data: number[] = []) {}
	push(n: number): void {
		this.data.push(n);
	}
	next(): number | undefined {
		const d = this.data;
		const top = d[0];
		const last = d.pop();
		if (!d.length || last === undefined) return top;
		d[0] = last;
		return top;
	}
}
class Store {
	private rows: number[] = [];
	hits = 0;
	all(): number[] {
		return this.rows;
	}
	counted(): number[] {
		this.hits++;
		return this.rows;
	}
	fresh(): number[] {
		this.rows = [];
		return this.rows;
	}
}
export function main(): void {
	const parts = new Parts();
	console.log(parts.has('a'), parts.made('a').n, parts.has('a'), parts.find('b') === undefined);
	const stack = new Stack();
	stack.push(1);
	stack.push(2);
	for (let x = stack.next(); x !== undefined; x = stack.next()) console.log(x);
	const s = new Store();
	s.all().push(1);
	s.counted().push(2);
	const n = s.counted().push(3);
	console.log(n, s.hits, s.all());
	s.fresh().push(4);
	if (s.counted().pop() === 4) console.log('four', s.hits, s.all().length);
	const total = s.counted().push(s.hits) + s.hits;
	console.log(total, s.all().join());
	const history: string[][] = [];
	let current: string[] = [];
	const begin = (): string[] => {
		current = [];
		history.push(current);
		return current;
	};
	begin().push('three');
	begin().push('four');
	console.log(history, current);
}
