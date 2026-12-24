// Classes that extend Map, Set and Array.
class Registry extends Map<string, number> {
	hits = 0;
	override set(key: string, value: number): this { this.hits++; return super.set(key.toUpperCase(), value); }
	override get(key: string): number { return super.get(key.toUpperCase()) ?? -1; }
	total(): number { let t = 0; for (const v of this.values()) t += v; return t; }
	largest(): string { let best = ''; let most = -Infinity; for (const [k, v] of this) if (v > most) { most = v; best = k; } return best; }
}
class Counter<T> extends Map<T, number> {
	add(item: T): number { const n = (this.get(item) ?? 0) + 1; this.set(item, n); return n; }
}
class Tags extends Set<string> {
	constructor(first?: string) { super(); if (first) this.add(first); }
	addAll(...items: string[]): this { for (const i of items) this.add(i); return this; }
	text(): string { return [...this].join('|') + '#' + this.size; }
}
class Stack<T> extends Array<T> {
	peek(): T | undefined { return this[this.length - 1]; }
	swap(): void { const a = this[0]!; this[0] = this[this.length - 1]!; this[this.length - 1] = a; }
}
class Loud extends Stack<number> {
	override push(...xs: number[]): number { console.log('push', xs.length); return super.push(...xs); }
	sum(): number { return this.reduce((a, b) => a + b, 0); }
}
class Sorted extends Registry { override set(key: string, value: number): this { return super.set('s' + key, value * 2); } }
function size(m: Map<string, number>): number { return m.size; }
function sumOf(xs: readonly number[]): number { let t = 0; for (const x of xs) t += x; return t; }
export function main(): void {
	const r = new Registry([['z', 9]]);
	r.set('a', 1).set('b', 5);
	console.log(r.size, r.get('a'), r.get('nope'), r.has('B'), r.total(), r.largest(), r.hits);
	for (const [k, v] of r) console.log(k, v);
	r.forEach((v, k) => console.log(k + '=' + v));
	r.delete('A');
	console.log([...r.keys()].join(), [...r].length, r instanceof Map, r instanceof Registry);
	const c = new Counter<string>();
	c.add('x'); c.add('x'); c.add('y');
	console.log(c.get('x'), c.size, size(c), [...c.entries()].map(([k, v]) => `${k}${v}`).join());
	const t = new Tags('one').addAll('two', 'one', 'three');
	console.log(t.text(), t.has('two'), t instanceof Set, Array.from(t).length);
	t.clear();
	console.log(t.size);
	const s = new Stack<number>();
	s.push(1, 2, 3);
	s.swap();
	console.log(s.peek(), s[0], s.length, s.join('-'), Array.isArray(s), s instanceof Array);
	s[1] = 20;
	s[1]! += 2;
	const [first, second] = s;
	console.log(first, second, s.pop(), s.length, s.map((x) => x * 2).join(), sumOf(s));
	for (const x of s) console.log(x);
	s.length = 0;
	console.log(s.length, s.at(-1) === undefined);
	const l = new Loud(4, 5);
	l.push(6);
	console.log(l.sum(), l.peek(), [...l, 7].join(), l.includes(5), l.indexOf(6), Math.max(...l));
	const o = new Sorted();
	o.set('q', 3);
	console.log(o.size, o.get('sq'), [...o.keys()].join(), o instanceof Registry, o instanceof Map);
}
