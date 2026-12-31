// Methods of values of several types, optional fields and arguments, and keys that are numbers.
class AJ {
	n?: number | undefined;
	s?: string | undefined;
	constructor(n?: number, s?: string) {
		this.n = n;
		this.s = s;
	}
}
interface SP {
	area(): number;
	name: string;
}
const mkP = (n: number): SP => ({ name: 's' + n, area: () => n * n });
function case1(): string {
	const v: string | number = 1 > 0 ? 2.5 : 'x';
	return typeof v === 'number' ? v.toFixed(2) : v.toUpperCase();
}
function case2(): string {
	const f = (v: string | number | null): string =>
		typeof v === 'number' ? v.toFixed(1) : v === null ? 'none' : v.toUpperCase();
	return f(2) + f(null) + f('ab');
}
function case3(): string {
	const f = (v: string | number): string =>
		typeof v === 'string'
			? v
					.trim()
					.split(',')
					.map((x) => x.padStart(3, '0'))
					.join('+')
			: v.toString();
	return f(' 1,2 ') + f(5);
}
function case4(): string {
	const f = (v: string | string[]): string =>
		Array.isArray(v) ? v.join('+') : v.charAt(0) + v.length;
	return f(['a', 'b']) + f('xyz');
}
function case5(): string {
	const f = (v: unknown): string => {
		if (typeof v === 'string')
			return v.slice(1).replace('b', 'c') + v.indexOf('b') + v.includes('b');
		if (typeof v === 'number') return v.toFixed(0);
		if (v instanceof Date) return String(v.getFullYear());
		return typeof v;
	};
	return f('abb') + f(3) + f(new Date(2020, 1, 1)) + f(undefined) + f({});
}
function case6(): string {
	const m = new Map<string, number>([['a', 1.25]]);
	let s = '';
	for (const [k, v] of m) s += k + v.toFixed(1);
	return s + m.get('a')!.toFixed(1) + (m.get('a') ?? 0).toFixed(1);
}
function case7(): string {
	const o: Record<string, number> = { a: 2 };
	return (
		Object.entries(o)
			.map(([k, v]) => k + v.toFixed(1))
			.join() +
		o['a']!.toFixed(1) +
		Object.values(o)
			.reduce((a, b) => a + b, 0)
			.toFixed(1)
	);
}
function case8(): string {
	const xs = [1, 2];
	const t = xs.reduce((a, b) => a + b, 0);
	const a = xs.map((x) => x / 2);
	return t.toFixed(1) + a[0]!.toFixed(2) + a.map((x) => x.toFixed(1)).join();
}
function case9(): string {
	const a = new AJ();
	const b = new AJ(0, '');
	return [
		a.n === undefined,
		a.s === undefined,
		b.n === undefined,
		b.s === undefined,
		b.n,
		a.n ?? 'd',
	].join();
}
function case10(): string {
	const f = (v: unknown): string => typeof v;
	return f(undefined) + f(null) + f(1);
}
function case11(): string {
	const f = (v: unknown): string => {
		if (v instanceof Date) return 'd';
		return typeof v;
	};
	return f(undefined) + f({});
}
function case12(): string {
	const f = (v: unknown): string => {
		if (typeof v === 'number') return v.toFixed(0);
		return typeof v;
	};
	return f(undefined) + f({});
}
function case13(): string {
	return (
		(0xff ^ 0x0f).toString(2) +
		(~7).toString() +
		(-1 >>> 28).toString(16) +
		(5 | 2) +
		(1 << 4) +
		(6 & 3).toFixed(1)
	);
}
function case14(): string {
	const r: Record<string, unknown> = { a: ' x ' };
	const k = 'a';
	const v: any = r[k];
	return v.trim() + v.slice(1) + v.toString().length;
}
function case15(): string {
	const a: any[] = [mkP(2), mkP(3)];
	return a.map((s) => s.name + s.area()).join();
}
function case16(): string {
	let t = true,
		u = false;
	return String((t ? 1 : 0) ^ (u ? 1 : 0)) + (5 & 1 ? 'odd' : 'even');
}
function case17(): string {
	const o: Record<string, number> = {};
	const n = 1;
	o[n] = 1;
	o['1'] = 2;
	return Object.keys(o).length + ',' + o[1] + o[n] + (1 in o) + (n in o) + ('1' in o);
}
function case18(): string {
	const q: Record<number, string> = { 1: 'a', 2: 'b' };
	const n = 2;
	let s = '';
	for (const k in q) s += typeof k + k;
	return s + q[n] + q[1] + Object.keys(q).join() + JSON.stringify(q);
}
function case19(): string {
	const m = new Map<number, string>([[1, 'a']]);
	const n = 1;
	m.set(n + 1, 'b');
	return (
		String(m.get(2)) +
		m.get(n) +
		m.has(1) +
		[...m.keys()].map((k) => typeof k).join() +
		m.get('1' as unknown as number)
	);
}
function case20(): string {
	const g: Record<number, number[]> = {};
	for (let i = 0; i < 6; i++) {
		(g[i % 3] ??= []).push(i);
	}
	return JSON.stringify(g) + g[0]!.length;
}
function case21(): string {
	const memo: Record<number, number> = {};
	const fib = (n: number): number => (n < 2 ? n : (memo[n] ??= fib(n - 1) + fib(n - 2)));
	return fib(30) + ',' + Object.keys(memo).length + ',' + memo[10];
}
function case22(): string {
	const s = new Set<number>([1, 2]);
	const n = 2.0;
	return [s.has(n), s.has(1), s.size, s.has(3 - 1), [...s].includes(2)].join();
}
function case23(): string {
	const w = (s: string): number => s.length;
	const words = ['a', 'b', 'a'];
	const freq = Object.entries(
		words.reduce(
			(m, w) => {
				m[w] = (m[w] || 0) + 1;
				return m;
			},
			{} as Record<string, number>,
		),
	).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
	const got: string[] = [];
	for (const m of 'a1b2'.matchAll(/([a-z])(\d)/g)) got.push(m[1]! + m[2]);
	return JSON.stringify(freq) + got.join() + w('abc');
}
export function main(): void {
	console.log(case1());
	console.log(case2());
	console.log(case3());
	console.log(case4());
	console.log(case5());
	console.log(case6());
	console.log(case7());
	console.log(case8());
	console.log(case9());
	console.log(case10());
	console.log(case11());
	console.log(case12());
	console.log(case13());
	console.log(case14());
	console.log(case15());
	console.log(case16());
	console.log(case17());
	console.log(case18());
	console.log(case19());
	console.log(case20());
	console.log(case21());
	console.log(case22());
	console.log(case23());
}
