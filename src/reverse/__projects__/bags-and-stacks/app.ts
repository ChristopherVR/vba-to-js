// A Set and a Map of its own, a stack, and a text builder.
class Bag {
	private readonly m = new Map<string, number>();
	add(k: string, n = 1) {
		this.m.set(k, (this.m.get(k) ?? 0) + n);
		return this;
	}
	has(k: string) {
		return this.m.has(k);
	}
	delete(k: string) {
		const n = this.m.get(k) ?? 0;
		if (n > 1) this.m.set(k, n - 1);
		else this.m.delete(k);
		return n > 0;
	}
	get size() {
		return [...this.m.values()].reduce((a, b) => a + b, 0);
	}
	entries() {
		return [...this.m.entries()];
	}
	forEach(f: (k: string, n: number) => void) {
		this.m.forEach((n, k) => f(k, n));
	}
	clear() {
		this.m.clear();
	}
	keys() {
		return [...this.m.keys()].sort();
	}
}
class Cells {
	private readonly d: Record<string, number> = {};
	get(r: number, c: number) {
		return this.d[`${r},${c}`] ?? 0;
	}
	set(r: number, c: number, v: number) {
		this.d[`${r},${c}`] = v;
		return this;
	}
	entries() {
		return Object.entries(this.d).map(([k, v]) => [...k.split(',').map(Number), v]);
	}
	get length() {
		return Object.keys(this.d).length;
	}
}
class Text {
	private parts: string[] = [];
	concat(...s: string[]) {
		this.parts.push(...s);
		return this;
	}
	replace(a: string, b: string) {
		this.parts = this.parts.map((p) => p.replaceAll(a, b));
		return this;
	}
	split(n: number) {
		const t = this.toString();
		return Array.from({ length: Math.ceil(t.length / n) }, (_, i) => t.slice(i * n, (i + 1) * n));
	}
	trim() {
		this.parts = this.parts.map((p) => p.trim());
		return this;
	}
	indexOf(s: string) {
		return this.toString().indexOf(s);
	}
	toString() {
		return this.parts.join('');
	}
	repeat(n: number) {
		this.parts = [this.toString().repeat(n)];
		return this;
	}
}
class Stack<T> {
	private xs: T[] = [];
	push(...x: T[]) {
		return this.xs.push(...x);
	}
	pop() {
		const [last] = this.xs.splice(-1, 1);
		return last;
	}
	peek() {
		return this.xs[this.xs.length - 1];
	}
	get length() {
		return this.xs.length;
	}
	splice(n: number) {
		const out: T[] = [];
		while (n-- > 0 && this.length) out.push(this.pop()!);
		return out;
	}
}
export function main(): void {
	const b = new Bag().add('a').add('b', 3).add('a');
	const log: string[] = [];
	b.forEach((k, n) => log.push(k + n));
	console.log(
		log,
		b.size,
		b.delete('a'),
		b.has('a'),
		b.delete('a'),
		b.has('a'),
		b.entries(),
		b.keys(),
	);
	b.clear();
	console.log(b.size);
	const c = new Cells().set(1, 2, 7).set(0, 0, 1);
	console.log(c.get(1, 2), c.get(5, 5), c.entries(), c.length);
	const t = new Text().concat(' ab ', 'cab').trim().replace('a', 'xx');
	console.log(`${t}`, t.split(3), t.indexOf('c'), `${t.repeat(2)}`);
	const s = new Stack<number>();
	console.log(
		s.push(1, 2, 3),
		s.pop(),
		s.peek(),
		s.length,
		s.push(8, 9),
		s.splice(3),
		s.length,
		s.pop(),
		s.pop(),
	);
}
