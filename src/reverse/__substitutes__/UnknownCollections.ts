// Maps, Sets, arrays and objects of classes of which nothing says what they are.
function mk(i: number): any {
	return [
		new Map<string, number>([
			['a', 1],
			['b', 2],
		]),
		new Set<number>([1, 2]),
		[1, 2, 3],
		'abc',
		{ size: 5, has: (x: string) => x + '!' },
	][i];
}
function part1(): void {
	const m = mk(0),
		s = mk(1),
		a = mk(2),
		t = mk(3),
		r = mk(4);
	for (const x of m) console.log(x);
	for (const [k, v] of m) console.log(k, v);
	for (const x of s) console.log(x);
	for (const x of a) console.log(x);
	for (const c of t) console.log(c);
	console.log(
		[...m].length,
		[...s, 9].length,
		[...a].length,
		[...t].join('-'),
		Array.from(m).length,
		Array.from(s),
	);
	console.log(
		Array.from(a),
		[...m.keys()],
		[...m.values()],
		[...m.entries()].length,
		[...a.keys()],
		[...a.entries()].length,
	);
	m.forEach((v: any) => {
		console.log(v);
	});
	s.forEach((v: any) => {
		console.log(v);
	});
	a.forEach((v: any) => {
		console.log(v);
	});
	let sum = 0;
	m.forEach((v: any, k: any) => {
		sum += v;
		console.log(k, v);
	});
	a.forEach((v: any, i: any) => {
		sum += v * i;
	});
	console.log(sum);
	console.log(
		m.set('z', 3).size,
		m.delete('a'),
		m.delete('q'),
		m.has('z'),
		m.get('nope'),
		s.add(7).has(7),
		s.size,
		r.size,
		r.has('q'),
	);
	s.clear();
	console.log(s.size, m.size);
}
class Reg {
	private m = new Map<string, any>();
	set(k: string, v: any): void {
		this.m.set(k, v);
	}
	get(k: string): any {
		return this.m.get(k);
	}
	has(k: string): boolean {
		return this.m.has(k);
	}
	delete(k: string): boolean {
		return this.m.delete(k);
	}
	get size(): number {
		return this.m.size;
	}
	keys(): string[] {
		return [...this.m.keys()];
	}
}
function use(u: any): void {
	u.set('a', 1);
	u.set('b', { q: 2 });
	console.log(u.get('a'), u.get('b').q, u.has('c'), u.size, u.delete('a'), u.size, u.keys());
}
function part2(): void {
	use(new Reg());
	const m: any = new Map();
	m.set('a', 1);
	console.log(m.get('a'), m.size, m.has('b'));
}
export function main(): void {
	part1();
	part2();
}
