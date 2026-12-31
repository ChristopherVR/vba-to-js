// Lists in Maps and records that are made when they are first asked for.
class Reg {
	private m = new Map<string, number[]>();
	private o: Record<string, number[]> = {};
	add(k: string, n: number): void {
		(this.m.get(k) ?? this.m.set(k, []).get(k)!).push(n);
		(this.o[k] || (this.o[k] = [])).push(n * 2);
	}
	show(): string {
		return [...this.m].map(([k, v]) => k + v.join('|')).join() + JSON.stringify(this.o);
	}
}
function count<T>(xs: T[], key: (x: T) => string): Map<string, T[]> {
	const m = new Map<string, T[]>();
	xs.forEach((x) => (m.get(key(x)) ?? m.set(key(x), []).get(key(x))!).push(x));
	return m;
}
function part1(): void {
	const r = new Reg();
	r.add('a', 1);
	r.add('b', 2);
	r.add('a', 3);
	console.log(r.show());
	const m = new Map<number, string[]>();
	const words = ['aa', 'b', 'cc', 'ddd'];
	for (const w of words) (m.get(w.length) ?? m.set(w.length, []).get(w.length)!).push(w);
	console.log(m.get(2), m.size);
	const g = new Map<string, Set<number>>();
	words.forEach((w, i) => (g.get(w) ?? g.set(w, new Set()).get(w)!).add(i));
	console.log(g.size, g.get('cc')!.has(2));
	console.log(
		count(words, (w) => w.charAt(0)).get('a'),
		count([1, 2, 3], (n) => (n % 2 ? 'odd' : 'even')).get('odd'),
	);
	if (m.size) (m.get(9) || m.set(9, ['x']).get(9)!).push('y');
	console.log(m.get(9));
	switch (m.size) {
		case 4:
			(m.get(8) ?? m.set(8, []).get(8)!).push('z');
			break;
	}
	console.log(m.get(8));
}
const groupBy = <T, K>(xs: Iterable<T>, key: (x: T) => K): Map<K, T[]> => {
	const m = new Map<K, T[]>();
	for (const x of xs) {
		const k = key(x);
		(m.get(k) ?? m.set(k, []).get(k)!).push(x);
	}
	return m;
};
function part2(): void {
	const g = groupBy([1, 2, 3], (x) => x > 1);
	console.log(g.size, g.get(true)?.length, g.get(false));
	const m = new Map([
		['a', 5],
		['b', 6],
	]);
	console.log(groupBy(m.values(), (x) => x > 5).get(true));
}
function part3(): void {
	const m = new Map<string, number[]>();
	(m.get('a') ?? m.set('a', []).get('a')!).push(1);
	(m.get('a') || m.set('a', []).get('a')!).push(2);
	console.log(m.get('a'));
}
function part4(): void {
	const o: Record<string, number[]> = {};
	(o['a'] ??= []).push(1);
	(o['a'] || (o['a'] = [])).push(2);
	(o.b ?? (o.b = [])).push(3);
	console.log(o);
}
function part5(): void {
	const m = new Map<string, Map<string, number[]>>();
	(m.get('a') ?? m.set('a', new Map()).get('a')!).set('q', [1]);
	m.get('a')!.get('q')!.push(2);
	console.log(m.get('a')!.get('q'));
}
export function main(): void {
	part1();
	part2();
	part3();
	part4();
	part5();
}
