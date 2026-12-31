// Items that are not there are undefined: they equal no 0 or empty text, and a store adds them.
interface OH {
	n?: number;
	s?: string;
	b?: boolean;
}
function gJ(x?: number): boolean {
	return x === 0;
}
function gK(x: string | undefined, y: string): boolean {
	return x === y;
}
function gL(x: number | null): string {
	return x === 0 ? 'zero' : x === null ? 'null' : 'num';
}
function firstS(xs: string[]): string | undefined {
	return xs[0];
}
class PT {
	private at = 0;
	constructor(private readonly t: string[]) {}
	peek(): string | undefined {
		return this.t[this.at];
	}
	next(): string | undefined {
		return this.t[this.at++];
	}
}
interface TX {
	k: string;
}
interface TY {
	k: string;
}
interface PLx {
	list: number[];
}
class BMx {
	cells: string[][] = [];
	put(r: number, c: number, v: string): void {
		(this.cells[r] ??= [])[c] = v;
	}
}
function fillOx(xs: number[], n: number): void {
	for (let i = 0; i < n; i++) xs[i] = n - i;
}
function case1(): string {
	const m = new Map<string, number>([['a', 0]]);
	return [m.get('a') === 0, m.get('b') === 0, m.get('b') !== 0].join();
}
function case2(): string {
	const m = new Map<string, string>([['a', '']]);
	const x = m.get('b');
	return [x === '', m.get('a') === '', x !== ''].join();
}
function case3(): string {
	const xs = ['', 'a'];
	return [xs.at(5) === '', xs.at(0) === ''].join();
}
function case4(): string {
	const ns = [0];
	return [ns.at(3) === 0, ns.at(0) === 0, ns[7] === 0].join();
}
function case5(): string {
	const r: Record<string, number> = { a: 0 };
	return [r['a'] === 0, r['b'] === 0].join();
}
function case6(): string {
	const r: Record<string, boolean> = { a: false };
	return [r['a'] === false, r['b'] === false].join();
}
function case7(): string {
	const o: OH = {};
	const p: OH = { n: 0, s: '', b: false };
	return [o.n === 0, o.s === '', o.b === false, p.n === 0, p.s === '', p.b === false].join();
}
function case8(): string {
	const f = (x?: number): boolean => x === 0;
	return [f(), f(0), f(1)].join();
}
function case9(): string {
	return [gJ(), gJ(0), gJ(1)].join();
}
function case10(): string {
	return [gK(undefined, ''), gK('', ''), gK('a', 'a')].join();
}
function case11(): string {
	return [gL(null), gL(0), gL(1)].join();
}
function case12(): string {
	const t = '(1+2)'.split('');
	let p = 0;
	let n = 0;
	while (t[p] !== undefined) {
		if (t[p] === '(') n++;
		p++;
	}
	return n + ':' + p;
}
function case13(): string {
	const st: string[] = [];
	let ok = true;
	for (const c of '())') {
		if (c === '(') st.push(c);
		else if (st[st.length - 1] === '(') st.pop();
		else ok = false;
	}
	return String(ok);
}
function case14(): string {
	const a = [1, 2, 3];
	const b = [1, 2];
	let same = true;
	for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) same = false;
	return String(same);
}
function case15(): string {
	const seen: boolean[] = [];
	const out: number[] = [];
	for (const n of [3, 1, 3]) {
		if (seen[n]) continue;
		seen[n] = true;
		out.push(n);
	}
	return out.join();
}
function case16(): string {
	const xs = [5, 6];
	const x = xs[2];
	return x === undefined ? 'none' : String(x);
}
function case17(): string {
	const xs = [5, 6];
	let i = 0;
	let x: number | undefined;
	let s = 0;
	while ((x = xs[i++]) !== undefined) s += x;
	return String(s);
}
function case18(): string {
	return String(firstS([])) + firstS(['a']);
}
function case19(): string {
	const p = new PT(['a', 'b']);
	let s = '';
	while (p.peek() !== undefined) s += p.next();
	return s + String(p.next());
}
function case20(): string {
	const g = [['a']];
	return (g[2]?.[0] ?? 'no') + (g[0]?.[4] ?? 'no') + String(g[0]?.[5] === undefined);
}
function case21(): string {
	const rows: string[][] = [];
	(rows[2] ??= []).push('x');
	rows[2]!.push('y');
	return rows.length + JSON.stringify(rows[2]);
}
function case22(): string {
	const xs: number[] = [1];
	xs.length = 3;
	return xs.length + String(xs[2] === undefined);
}
function case23(): string {
	const ts: TX[] = [{ k: 'a' }];
	const t = ts[1];
	return (t ? t.k : 'none') + (ts[1]?.k ?? 'x') + (ts[0]?.k ?? 'x');
}
function case24(): string {
	const ts: TY[] = [{ k: 'a' }];
	let i = 0;
	while (ts[i] && ts[i]!.k === 'a') i++;
	return String(i);
}
function case25(): string {
	const xs = [3, 4];
	const [a, b, c] = xs;
	return `${a}${b}${c}`;
}
function case26(): string {
	const xs: (number | null)[] = [null, 0];
	return [xs[0] === null, xs[1] === null, xs[1] === 0].join();
}
function case27(): string {
	const d: number[][] = [];
	for (let i = 0; i <= 2; i++) {
		d[i] = [i];
		for (let j = 1; j <= 2; j++)
			d[i]![j] = i === 0 ? j : Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1);
	}
	return JSON.stringify(d);
}
function case28(): string {
	const h: number[] = [];
	h[0] = 5;
	h[2] = 7;
	return h.length + JSON.stringify(h);
}
function case29(): string {
	const a: number[] = [];
	for (let i = 0; i < 4; i++) a[i] = i * i;
	return JSON.stringify(a);
}
function case30(): string {
	const a: number[] = [];
	a[a.length] = 5;
	a[a.length] = 6;
	return JSON.stringify(a);
}
function case31(): string {
	const a: string[] = ['x'];
	a[1] = 'y';
	return a.join();
}
function case32(): string {
	const g: number[][] = [];
	for (let y = 0; y < 2; y++) {
		g[y] = [];
		for (let x = 0; x < 3; x++) g[y]![x] = x * y;
	}
	return JSON.stringify(g);
}
function case33(): string {
	const a = new Array<number>(3);
	a[0] = 1;
	a[2] = 3;
	return String(a.length) + a[2];
}
function case34(): string {
	const memo: number[] = [];
	const fib = (n: number): number => {
		if (n < 2) return n;
		const m = memo[n];
		if (m !== undefined) return m;
		return (memo[n] = fib(n - 1) + fib(n - 2));
	};
	return String(fib(30));
}
function case35(): string {
	const count: number[] = [];
	for (const n of [1, 3, 1]) count[n] = (count[n] ?? 0) + 1;
	return count.length + ':' + count[1] + count[3];
}
function case36(): string {
	const a: number[] = [1];
	const [x, y = 9] = a;
	return `${x}${y}${a[5] ?? 'none'}`;
}
function case37(): string {
	const p: PLx = { list: [] };
	p.list[0] = 4;
	p.list[1] = 5;
	return JSON.stringify(p);
}
function case38(): string {
	const b = new BMx();
	b.put(0, 0, 'a');
	b.put(1, 0, 'b');
	b.put(1, 1, 'c');
	return JSON.stringify(b.cells);
}
function case39(): string {
	const a: number[] = [];
	a.length = 3;
	return String(a.length);
}
function case40(): string {
	const a: number[] = [];
	fillOx(a, 3);
	return a.join();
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
	console.log(case24());
	console.log(case25());
	console.log(case26());
	console.log(case27());
	console.log(case28());
	console.log(case29());
	console.log(case30());
	console.log(case31());
	console.log(case32());
	console.log(case33());
	console.log(case34());
	console.log(case35());
	console.log(case36());
	console.log(case37());
	console.log(case38());
	console.log(case39());
	console.log(case40());
}
