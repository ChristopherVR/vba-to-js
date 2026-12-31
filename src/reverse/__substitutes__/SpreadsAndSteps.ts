// Object spreads beside iterable classes, regular expressions in generators, and callbacks whose value nobody takes.
interface L1 {
	s: string;
	vat?: string;
}
class O1 {
	lines: L1[] = [];
	add(s: string, { qty = 1, vat }: { qty?: number; vat?: string } = {}): this {
		this.lines.push({ s: s + qty, ...(vat && { vat }) });
		return this;
	}
}
interface L2 {
	s: string;
	vat?: string;
}
const T3 = { standard: 0.2, reduced: 0.05, zero: 0 } as const;
type R3 = keyof typeof T3;
interface O6 {
	st: string;
}
type T7 = { type: 'num'; value: number } | { type: 'op'; value: string };
class P7 {
	constructor(
		private readonly ts: T7[],
		private i = 0,
	) {}
	peek(): T7 | undefined {
		return this.ts[this.i];
	}
	go(): string {
		const t = this.peek();
		if (t?.type !== 'op') return 'no';
		return 'yes' + t.value;
	}
}
type T8 = { type: 'num'; value: number } | { type: 'op'; value: string };
function* lex8(): Generator<T8> {
	yield { type: 'num', value: 1 };
	yield { type: 'op', value: '+' };
}
class P8 {
	readonly ts: T8[];
	i = 0;
	constructor() {
		this.ts = [...lex8()];
	}
}
function* lex9(src: string): Generator<string> {
	const re = /\s*(?:(\d+(?:\.\d+)?)|([a-z]\w*)|([-+*/^])|([(),]))/gy;
	while (re.lastIndex < src.trimEnd().length) {
		const m = re.exec(src);
		if (!m) throw new Error('bad');
		const [, num, name, op, paren] = m;
		if (num !== undefined) yield 'n' + num;
		else if (name !== undefined) yield 'v' + name;
		else if (op) yield 'o' + op;
		else yield 'p' + paren!;
	}
}
interface L11 {
	s: string;
	p: number;
	vat?: string;
	tags?: string[];
}
type V12 = 'a' | 'zero';
interface L12 {
	s: string;
	vat?: V12;
}
class O12 {
	constructor(private readonly ls: L12[]) {}
	add(s: string, { vat, tags }: { vat?: V12; tags?: string[] } = {}): this {
		this.ls.push({ s, ...(vat && { vat }), ...(tags ? { tags } : {}) });
		return this;
	}
	tot(): string {
		let r = '';
		for (const { s, vat: rate = 'a' } of this.ls) r += s + rate;
		return r;
	}
}
class O13 {
	constructor(private st: string) {}
	get status(): string {
		return this.st;
	}
}
class O14 {
	constructor(private st: string) {}
	get status(): string {
		return this.st;
	}
}
class O15 {
	constructor(readonly status: string) {}
}
type H16<T> = (p: T) => void;
interface E16 {
	m: { k: string };
}
class Em16 {
	hs: H16<E16['m']>[] = [];
	on(h: H16<E16['m']>): void {
		this.hs.push(h);
	}
	go(): void {
		this.hs.forEach((h) => h({ k: 'z' }));
	}
}
function* g18(): Generator<string> {
	const re = /(\d)/g;
	let m;
	while ((m = re.exec('1a2'))) yield m[1]!;
}
function* g19(): Generator<string> {
	const re = /(\d)|(a)/gy;
	const s = '1a2';
	while (re.lastIndex < s.length) {
		const m = re.exec(s);
		if (!m) return;
		yield (m[1] ?? '-') + re.lastIndex;
	}
}
function* g20(): Generator<string> {
	const re = /(\d)|(a)/gy;
	const s = '1a2';
	while (re.lastIndex < s.length) {
		const at = re.lastIndex,
			m = re.exec(s);
		if (!m) return;
		const [, n, a] = m;
		if (n !== undefined) yield 'n' + n;
		else yield 'a' + a! + at;
	}
}
function* g21(): Generator<string> {
	for (const m of ['1', '2']) {
		const [n] = [m + m];
		if (n === '11') yield 'x' + n;
		else yield 'y' + n;
	}
}
function* g22(n: number): Generator<number> {
	let i = 0;
	while (i < n) {
		const m = i * 2;
		i++;
		const [, b] = [m, m + 1];
		yield b!;
	}
}
function* g23(): Generator<string> {
	const xs = [
		['1', '1', undefined],
		['a', undefined, 'a'],
	];
	let i = 0;
	while (i < 2) {
		const m = xs[i++] as any;
		if (!m) return;
		const [, n, a] = m;
		yield String(n) + a;
	}
}
function* g24(): Generator<string> {
	const xs = [
		['1', '1', undefined],
		['a', undefined, 'a'],
	];
	let i = 0;
	while (i < 2) {
		const m = xs[i++] as any;
		if (!m) return;
		const p = [...m];
		const n = p[1],
			a = p[2];
		yield String(n) + a;
	}
}
function* g25(): Generator<string> {
	const re = /(\d)|(a)/gy;
	const s = '1a';
	let k = 0;
	while (k++ < 2) {
		const m = re.exec(s);
		if (!m) return;
		const n = m[1],
			a = m[2];
		yield String(n) + a;
	}
}
function* g26(): Generator<string> {
	const re = /(\d)|(a)/g;
	const s = '1a';
	let k = 0;
	while (k++ < 2) {
		const m = re.exec(s);
		if (!m) return;
		const n = m[1],
			a = m[2];
		yield String(n) + a;
	}
}
function* g27(): Generator<string> {
	const re = /(\d)|(a)/gy;
	const s = '1a2';
	while (re.lastIndex < s.length) {
		const m = re.exec(s);
		if (!m) return;
		const [, n, a] = m;
		if (n !== undefined) yield 'n' + n;
		else yield 'a' + a!;
	}
}
function* g28(): Generator<string> {
	const re = /(\d)|(a)/gy;
	const s = '1a2';
	while (re.lastIndex < s.length) {
		const m = re.exec(s);
		if (!m) return;
		const [, n, a] = m;
		yield String(n) + String(a);
	}
}
function* g29(): Generator<string> {
	const re = /(\d)|(a)/gy;
	const s = '1a2';
	let k = 0;
	while (k++ < 3) {
		const m = re.exec(s);
		if (!m) return;
		const [, n] = m;
		yield String(n);
	}
}
function* g30(): Generator<string> {
	const re = /(\d)|(a)/gy;
	const s = '1a2';
	let k = 0;
	while (k++ < 3) {
		const m = re.exec(s);
		if (!m) return;
		const [x] = m;
		yield x!;
	}
}
function* g31(): Generator<string> {
	const re = /(\d)|(a)/g;
	const s = '1a2';
	let k = 0;
	while (k++ < 3) {
		const m = re.exec(s);
		if (!m) return;
		const [x] = m;
		yield x!;
	}
}
function* g32(): Generator<string> {
	const xs = [
		['1', '2'],
		['3', '4'],
	];
	let k = 0;
	while (k < 2) {
		const m = xs[k++];
		if (!m) return;
		const [x] = m;
		yield x!;
	}
}
function* g33(): Generator<string> {
	const xs = [
		['1', '2'],
		['3', '4'],
	];
	let k = 0;
	while (k < 2) {
		const m: string[] | null = xs[k++] ?? null;
		if (!m) return;
		const [x] = m;
		yield x!;
	}
}
class Bag34 {
	constructor(private readonly xs: string[]) {}
	*[Symbol.iterator](): IterableIterator<string> {
		yield* this.xs;
	}
}
function case1(): string {
	const o = new O1();
	o.add('a', { qty: 2, vat: 'zero' }).add('b');
	return JSON.stringify(o.lines);
}
function case2(): string {
	const ls: L2[] = [{ s: 'a', vat: 'zero' }, { s: 'b' }];
	let r = '';
	for (const { s, vat: rate = 'standard' } of ls) r += s + rate;
	return r;
}
function case3(): string {
	const f = (r: R3 = 'standard'): number => 100 * T3[r];
	return [f(), f('reduced'), f('zero')].join();
}
function case4(): string {
	const st = ['a', 'b', 'a'];
	const by = st.reduce<Record<string, number>>(
		(acc, s) => ({ ...acc, [s]: (acc[s] ?? 0) + 1 }),
		{},
	);
	return JSON.stringify(by) + Object.entries(by).length;
}
function case5(): string {
	const st = ['a', 'b'];
	let m: Record<string, number> = {};
	for (const s of st) m = { ...m, [s]: s.length };
	return JSON.stringify(m);
}
function case6(): string {
	const st: O6[] = [{ st: 'a' }, { st: 'b' }];
	const by = st.reduce<Partial<Record<string, number>>>(
		(acc, o) => ({ ...acc, [o.st]: (acc[o.st] ?? 0) + 1 }),
		{},
	);
	return JSON.stringify(by);
}
function case7(): string {
	return (
		new P7([{ type: 'op', value: '+' }]).go() +
		new P7([{ type: 'num', value: 1 }]).go() +
		new P7([]).go()
	);
}
function case8(): string {
	return new P8().ts.map((t) => t.type + t.value).join() + new P8().ts.length;
}
function case9(): string {
	return [...lex9('1 + x2 * (3.5)')].join(' ');
}
function case10(): string {
	const re = /\s*(?:(\d+)|([a-z]+)|([+*]))/gy;
	const s = '1 + x';
	const o: string[] = [];
	while (re.lastIndex < s.length) {
		const m = re.exec(s);
		if (!m) break;
		const [, n, v, op] = m;
		o.push(n !== undefined ? 'n' + n : v !== undefined ? 'v' + v : 'o' + op);
	}
	return o.join();
}
function case11(): string {
	const ls: L11[] = [];
	const add = (s: string, vat?: string, tags?: string[]): void => {
		ls.push({ s, p: 1, ...(vat && { vat }), ...(tags ? { tags } : {}) });
	};
	add('a', 'zero');
	add('b');
	add('c', undefined, ['t']);
	return JSON.stringify(ls);
}
function case12(): string {
	return new O12([{ s: 'q', vat: 'zero' }]).add('x', { vat: 'zero' }).add('y').tot();
}
function case13(): string {
	const by = [new O13('a'), new O13('b'), new O13('a')].reduce<Partial<Record<string, number>>>(
		(acc, o) => ({ ...acc, [o.status]: (acc[o.status] ?? 0) + 1 }),
		{},
	);
	return JSON.stringify(by) + Object.entries(by).length;
}
function case14(): string {
	const o = new O14('a');
	const by: Record<string, number> = { [o.status]: 1, b: 2 };
	return JSON.stringify(by);
}
function case15(): string {
	const o = new O15('a');
	const by: Record<string, number> = { [o.status]: 1, b: 2 };
	return JSON.stringify(by);
}
function case16(): string {
	const seen: string[] = [];
	const e = new Em16();
	e.on(({ k }) => seen.push(k + 1));
	e.on((p) => seen.push(p.k));
	e.on((p) => void seen.push('v' + p.k));
	e.go();
	return seen.join();
}
function case17(): string {
	const seen: string[] = [];
	const f: (s: string) => void = (s) => seen.push(s);
	f('a');
	const g = (cb: (s: string) => void): void => cb('q');
	g((s) => seen.push(s));
	return seen.join();
}
function case18(): string {
	return [...g18()].join();
}
function case19(): string {
	return [...g19()].join();
}
function case20(): string {
	return [...g20()].join();
}
function case21(): string {
	return [...g21()].join();
}
function case22(): string {
	return [...g22(3)].join();
}
function case23(): string {
	return [...g23()].join();
}
function case24(): string {
	return [...g24()].join();
}
function case25(): string {
	return [...g25()].join();
}
function case26(): string {
	return [...g26()].join();
}
function case27(): string {
	return [...g27()].join();
}
function case28(): string {
	return [...g28()].join();
}
function case29(): string {
	return [...g29()].join();
}
function case30(): string {
	return [...g30()].join();
}
function case31(): string {
	return [...g31()].join();
}
function case32(): string {
	return [...g32()].join();
}
function case33(): string {
	return [...g33()].join();
}
function case34(): string {
	const base = { a: 1, b: 2 };
	const more = { ...base, b: 3, ...(base.a && { c: 4 }) };
	return JSON.stringify(more) + [...new Bag34(['x', 'y'])].join();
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
}
