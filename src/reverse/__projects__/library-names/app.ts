// A class with methods named as the library's are, each with other parameters.
class Odd {
	items: number[] = [];
	names = new Map<string, number>();
	seen = new Set<string>();
	text = 'abcabc';
	push(x: number) {
		this.items.push(x);
		return this;
	}
	pushAll(xs: number[]) {
		this.items.push(...xs);
		return this.items.length;
	}
	pop() {
		return this.items.pop() ?? -1;
	}
	shift(n: number, m: number) {
		return n + m;
	}
	unshift(x: number) {
		this.items.unshift(x, x + 1);
	}
	max() {
		return Math.max(...this.items);
	}
	min() {
		return Math.min(0, ...this.items);
	}
	round() {
		return Math.round(2.5) + Math.round(1.2);
	}
	abs(a: number, b: number) {
		return Math.abs(a - b);
	}
	floor() {
		return Math.floor(2.7);
	}
	slice() {
		return this.items.slice(1, 3);
	}
	splice(at: number) {
		return this.items.splice(at, 1, 50, 60);
	}
	concat(x: number) {
		return this.items.concat([x], x + 1);
	}
	join() {
		return this.items.join('-');
	}
	indexOf(a: number, b: number) {
		return this.items.indexOf(a + b);
	}
	includes(a: string) {
		return this.text.includes(a, 1);
	}
	map(k: number) {
		return this.items.map((x, i) => x * k + i);
	}
	filter() {
		return this.items.filter((x) => x > 2);
	}
	reduce() {
		return this.items.reduce((a, b) => a + b, 0);
	}
	forEach(f: (x: number) => void) {
		this.items.forEach((x) => f(x));
	}
	find(x: number) {
		return this.items.find((y) => y > x);
	}
	sort() {
		return [...this.items].sort((a, b) => b - a);
	}
	reverse() {
		return [...this.items].reverse();
	}
	get(k: string, d: number) {
		return this.names.get(k) ?? d;
	}
	set(k: string) {
		this.names.set(k, k.length);
		return this;
	}
	has(a: string, b: string) {
		return this.names.has(a) && this.names.has(b);
	}
	delete() {
		return this.names.delete('k');
	}
	add(...xs: string[]) {
		for (const x of xs) this.seen.add(x);
		return this.seen.size;
	}
	keys() {
		return [...this.names.keys()];
	}
	values() {
		return [...this.names.values()];
	}
	entries() {
		return Object.entries({ a: 1 });
	}
	replace(a: string) {
		return this.text.replace(a, 'X');
	}
	split() {
		return this.text.split('b');
	}
	charAt(i: number) {
		return this.text.charAt(i) + this.text.charAt(i + 1);
	}
	trim() {
		return ' x '.trim();
	}
	padStart() {
		return this.text.padStart(8, '*');
	}
	repeat() {
		return this.text.repeat(2);
	}
	substring() {
		return this.text.substring(1, 3);
	}
	at() {
		return this.items.at(-1);
	}
	flat() {
		return [[1], [2, 3]].flat();
	}
	fill(n: number) {
		return new Array<number>(n).fill(7);
	}
	every() {
		return this.items.every((x) => x > 0);
	}
	some() {
		return this.items.some((x) => x > 90);
	}
	parse() {
		return JSON.parse('{"q":1}') as { q: number };
	}
	stringify(a: number, b: number) {
		return JSON.stringify([a, b]);
	}
	log(a: string) {
		console.log('log', a, 1);
	}
	from() {
		return Array.from('ab');
	}
	of() {
		return Array.of(1, 2);
	}
	isArray() {
		return Array.isArray(this.items);
	}
	assign() {
		return Object.assign({ a: 1 }, { b: 2 }, { c: 3 });
	}
	toFixed() {
		return (1.25).toFixed(1);
	}
	now() {
		return Date.now() > 5;
	}
	test(a: string, b: string) {
		return /a/.test(a + b);
	}
	exec() {
		return /b(c)/.exec(this.text)?.[1];
	}
}
export function main(): void {
	const o = new Odd();
	o.push(3).push(4);
	console.log(o.pushAll([5, 6, 7]), o.pop(), o.shift(1, 2));
	o.unshift(0);
	console.log(o.items, o.max(), o.min(), o.round(), o.abs(3, 9), o.floor());
	console.log(o.slice(), o.splice(1), o.items, o.concat(8), o.join(), o.indexOf(1, 2));
	console.log(o.includes('a'), o.map(2), o.filter(), o.reduce(), o.find(5), o.sort(), o.reverse());
	const got: number[] = [];
	o.forEach((x) => got.push(x));
	console.log(
		got,
		o.get('k', 9),
		o.set('k').set('kk').get('k', 9),
		o.has('k', 'kk'),
		o.keys(),
		o.values(),
		o.delete(),
		o.has('k', 'kk'),
		o.add('a', 'b', 'a'),
		o.entries(),
	);
	console.log(
		o.replace('b'),
		o.split(),
		o.charAt(1),
		o.trim(),
		o.padStart(),
		o.repeat(),
		o.substring(),
		o.at(),
		o.flat(),
		o.fill(2),
		o.every(),
		o.some(),
	);
	o.log('z');
	console.log(
		o.parse().q,
		o.stringify(1, 2),
		o.from(),
		o.of(),
		o.isArray(),
		o.assign(),
		o.toFixed(),
		o.now(),
		o.test('x', 'a'),
		o.exec(),
	);
	const xs = [1];
	xs.push(...[2, 3]);
	xs.push(...o.items.slice(0, 2));
	xs.unshift(9, 8);
	console.log(
		xs,
		xs.concat(1, [2]),
		xs.shift(),
		xs.indexOf(3),
		Math.max(...xs),
		Math.min(...xs),
		xs.slice(-2),
	);
	const m = new Map([['a', 1]]);
	m.set('b', 2).set('c', 3);
	m.delete('a');
	const s = new Set([1]);
	s.add(2).add(3);
	console.log(
		[...m],
		m.get('b'),
		m.has('a'),
		[...s],
		s.has(3),
		'a,b'.split(','),
		'abc'.replace('b', 'z'),
		'x'.padStart(3, '-'),
		'hello'.slice(1, 3),
	);
}
