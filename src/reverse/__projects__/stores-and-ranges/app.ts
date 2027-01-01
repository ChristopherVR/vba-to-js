// Interfaces and plain objects with the library's names.
interface Store<T> {
	get(k: string): T | undefined;
	set(k: string, v: T): void;
	keys(): string[];
	delete(k: string): boolean;
}
class MemStore<T> implements Store<T> {
	private o: Record<string, T> = {};
	get(k: string) {
		return this.o[k];
	}
	set(k: string, v: T) {
		this.o[k] = v;
	}
	keys() {
		return Object.keys(this.o);
	}
	delete(k: string) {
		const had = k in this.o;
		delete this.o[k];
		return had;
	}
}
class LogStore<T> implements Store<T> {
	constructor(
		private readonly inner: Store<T>,
		private readonly log: string[],
	) {}
	get(k: string) {
		this.log.push(`get ${k}`);
		return this.inner.get(k);
	}
	set(k: string, v: T) {
		this.log.push(`set ${k}`);
		this.inner.set(k, v);
	}
	keys() {
		return this.inner.keys();
	}
	delete(k: string) {
		return this.inner.delete(k);
	}
}
const makeQueue = <T>() => {
	const xs: T[] = [];
	return {
		push: (x: T) => {
			xs.push(x);
		},
		shift: () => xs.shift(),
		get length() {
			return xs.length;
		},
		forEach(f: (x: T, i: number) => void) {
			xs.forEach(f);
		},
		map<U>(f: (x: T) => U) {
			return xs.map(f);
		},
	};
};
const range = {
	from: 1,
	to: 4,
	*[Symbol.iterator]() {
		for (let i = this.from; i <= this.to; i++) yield i;
	},
	map(f: (n: number) => number) {
		return [...this].map(f);
	},
	includes(n: number) {
		return n >= this.from && n <= this.to;
	},
};
function useStore(s: Store<number>, k: string): number {
	s.set(k, (s.get(k) ?? 0) + 1);
	return s.get(k)!;
}
export function main(): void {
	const log: string[] = [];
	const s: Store<number> = new LogStore(new MemStore<number>(), log);
	console.log(useStore(s, 'a'), useStore(s, 'a'), s.keys(), s.delete('a'), s.delete('a'), log);
	const q = makeQueue<string>();
	q.push('x');
	q.push('y');
	let out = '';
	q.forEach((x, i) => {
		out += x + i;
	});
	console.log(
		out,
		q.length,
		q.map((x) => x + out.length),
		q.shift(),
		q.length,
	);
	const k = 3;
	console.log(
		range.map((n) => n * k),
		range.includes(k),
		range.includes(9),
		Math.max(...range),
		[...range].reverse(),
	);
}
