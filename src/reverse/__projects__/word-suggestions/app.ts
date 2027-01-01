// Trie, edit distance and suggestions.
class Trie {
	private readonly kids = new Map<string, Trie>();
	private end = false;
	add(...ws: string[]) {
		for (const w of ws) {
			let t: Trie = this;
			for (const c of w) {
				let k = t.kids.get(c);
				if (!k) t.kids.set(c, (k = new Trie()));
				t = k;
			}
			t.end = true;
		}
		return this;
	}
	private at(p: string): Trie | undefined {
		let t: Trie | undefined = this;
		for (const c of p) t = t?.kids.get(c);
		return t;
	}
	has(w: string) {
		return this.at(w)?.end ?? false;
	}
	*words(p = ''): IterableIterator<string> {
		const t = this.at(p);
		if (t) yield* t.walk(p);
	}
	private *walk(p: string): IterableIterator<string> {
		if (this.end) yield p;
		for (const [c, k] of [...this.kids].sort(([a], [b]) => (a < b ? -1 : 1))) yield* k.walk(p + c);
	}
	get size(): number {
		return [...this.kids.values()].reduce((n, k) => n + k.size, this.end ? 1 : 0);
	}
}
const dist = (a: string, b: string): number => {
	let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
	for (let i = 1; i <= a.length; i++) {
		const cur = [i];
		for (let j = 1; j <= b.length; j++)
			cur[j] = Math.min(
				prev[j]! + 1,
				cur[j - 1]! + 1,
				prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
			);
		prev = cur;
	}
	return prev[b.length]!;
};
export function main(): void {
	const t = new Trie().add('car', 'card', 'care', 'cat', 'dog');
	console.log(t.size, t.has('car'), t.has('ca'), t.has(''), [...t.words('car')], [...t.words('x')]);
	const near = (w: string, n = 2) =>
		[...t.words()]
			.map((x) => ({ x, d: dist(w, x) }))
			.filter(({ d }) => d <= n)
			.sort((a, b) => a.d - b.d || a.x.localeCompare(b.x))
			.map(({ x, d }) => x + d);
	console.log(near('cart'), near('dig', 1), dist('', 'abc'), dist('kitten', 'sitting'));
	const it = t.words('c');
	console.log(it.next(), it.next().value, [...it].length);
}
