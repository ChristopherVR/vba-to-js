// An LRU cache, a trie and a scheduler with generics and iterators.
class LRU<K, V> implements Iterable<[K, V]> {
	#map = new Map<K, V>();
	hits = 0;
	static of<V>(size: number, entries: Record<string, V>): LRU<string, V> {
		const c = new LRU<string, V>(size);
		for (const [k, v] of Object.entries(entries)) c.set(k, v);
		return c;
	}
	constructor(
		readonly size: number,
		private readonly onEvict?: (k: K, v: V) => void,
	) {}
	get(k: K): V | undefined {
		if (!this.#map.has(k)) return undefined;
		const v = this.#map.get(k)!;
		this.#map.delete(k);
		this.#map.set(k, v);
		this.hits++;
		return v;
	}
	set(k: K, v: V): this {
		this.#map.delete(k);
		this.#map.set(k, v);
		if (this.#map.size > this.size) {
			const [old, gone] = this.#map.entries().next().value!;
			this.#map.delete(old);
			this.onEvict?.(old, gone);
		}
		return this;
	}
	*[Symbol.iterator](): IterableIterator<[K, V]> {
		yield* this.#map;
	}
}
class Trie {
	private kids: Record<string, Trie> = {};
	private end = false;
	add(...words: string[]): this {
		for (const w of words) {
			let at: Trie = this;
			for (const ch of w) at = at.kids[ch] ??= new Trie();
			at.end = true;
		}
		return this;
	}
	*find(prefix: string): Generator<string> {
		let at: Trie | undefined = this;
		for (const ch of prefix) {
			at = at.kids[ch];
			if (!at) return;
		}
		yield* at.walk(prefix);
	}
	private *walk(path: string): Generator<string> {
		if (this.end) yield path;
		for (const ch of Object.keys(this.kids).sort()) yield* this.kids[ch]!.walk(path + ch);
	}
}
interface Task {
	name: string;
	cost: number;
	needs?: string[];
}
function schedule(tasks: readonly Task[], workers: number): { order: string[][]; total: number } {
	const left = new Map(tasks.map((t) => [t.name, { ...t, needs: new Set(t.needs) }] as const));
	const order: string[][] = Array.from({ length: workers }, () => []);
	const busy: { at: number; w: number; name: string }[] = [];
	let now = 0;
	const free = [...Array(workers).keys()];
	while (left.size || busy.length) {
		for (const t of [...left.values()]
			.filter((t) => !t.needs.size)
			.sort((a, b) => b.cost - a.cost || a.name.localeCompare(b.name))) {
			const w = free.shift();
			if (w === undefined) break;
			left.delete(t.name);
			order[w]!.push(`${t.name}@${now}`);
			busy.push({ at: now + t.cost, w, name: t.name });
		}
		if (!busy.length) throw new Error(`cycle: ${[...left.keys()].join(', ')}`);
		busy.sort((a, b) => a.at - b.at);
		const { at, w, name } = busy.shift()!;
		now = at;
		free.push(w);
		free.sort();
		left.forEach((t) => t.needs.delete(name));
	}
	return { order, total: now };
}
export function main(): void {
	const gone: string[] = [];
	const c = new LRU<string, number>(2, (k, v) => gone.push(k + v));
	c.set('a', 1).set('b', 2).get('a');
	c.set('c', 3).set('a', 4);
	console.log([...c], gone, c.hits, c.get('b') ?? 'none');
	console.log(new Map(LRU.of(2, { x: [1], y: [2], z: [3] })));
	const t = new Trie().add('car', 'card', 'care', 'cat', 'dog');
	console.log(
		[...t.find('car')],
		[...t.find('x')].length,
		Array.from(t.find(''), (w) => w.length),
	);
	for (const w of t.find('c')) {
		if (w === 'care') break;
		console.log(w);
	}
	console.log(
		schedule(
			[
				{ name: 'a', cost: 3 },
				{ name: 'b', cost: 2 },
				{ name: 'c', cost: 2, needs: ['a', 'b'] },
				{ name: 'd', cost: 1, needs: ['b'] },
			],
			2,
		),
	);
	try {
		schedule(
			[
				{ name: 'p', cost: 1, needs: ['q'] },
				{ name: 'q', cost: 1, needs: ['p'] },
			],
			1,
		);
	} catch (e) {
		console.log((e as Error).message);
	}
}
