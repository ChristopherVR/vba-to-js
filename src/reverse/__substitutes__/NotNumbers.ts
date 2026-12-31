// Numbers that a program asks about: a division by zero, text that is no number, NaN and Infinity.
function ratioM(a: number, b: number): number {
	return a / b;
}
function showM(x: number): string {
	return Number.isFinite(x) ? x.toFixed(2) : '-';
}
class SN {
	sum = 0;
	n = 0;
	add(x: number): void {
		this.sum += x;
		this.n++;
	}
	get mean(): number {
		return this.sum / this.n;
	}
}
class VO {
	constructor(readonly t: number[]) {}
	avg(): number {
		return this.t.reduce((a, b) => a + b, 0) / this.t.length;
	}
}
interface RP {
	mean: number;
	n: number;
}
function statsP(xs: number[]): RP {
	const s = xs.reduce((a, b) => a + b, 0);
	return { mean: s / xs.length, n: xs.length };
}
function rootsQ(a: number, b: number, c: number): string {
	const d = Math.sqrt(b * b - 4 * a * c);
	if (isNaN(d)) return 'none';
	return [(-b - d) / (2 * a), (-b + d) / (2 * a)].join(' ');
}
function parseQtyDx(s: string): number {
	const n = Number(s.trim());
	return Number.isInteger(n) && n > 0 ? n : NaN;
}
function case1(): string {
	const f = (a: number, b: number): number => a / b;
	return [f(1, 0) === Infinity, f(-1, 0) === -Infinity, Number.isNaN(f(0, 0)), f(1, 4)].join();
}
function case2(): string {
	const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
	return String(isFinite(mean([])) ? mean([]) : 'no data') + mean([1, 2]);
}
function case3(): string {
	const avg = (s: number, n: number): string => (n ? (s / n).toFixed(1) : '-');
	return avg(3, 2) + avg(1, 0);
}
function case4(): string {
	const r = 5 / 0;
	return String(r) + (r > 1e300) + (-r < 0) + Math.min(r, 3);
}
function case5(): string {
	const p = (a: number, b: number): string => {
		const x = a / b;
		return Number.isFinite(x) ? x.toFixed(2) : 'n/a';
	};
	return p(1, 3) + p(1, 0) + p(0, 0);
}
function case6(): string {
	const x = 5 % 0;
	return String(Number.isNaN(x)) + (7 % 3) + (-7 % 3);
}
function case7(): string {
	let best = Infinity;
	for (const n of [3, 1, 2]) if (n < best) best = n;
	return String(best) + (best === Infinity);
}
function case8(): string {
	const pct = (a: number, b: number): number => (a / b) * 100 || 0;
	return [pct(1, 4), pct(0, 0)].join();
}
function case9(): string {
	const n = Number('abc');
	return isNaN(n) ? 'bad' : String(n);
}
function case10(): string {
	const parse = (s: string): number | null => {
		const n = parseFloat(s);
		return Number.isNaN(n) ? null : n;
	};
	return String(parse('1.5kg')) + parse('x');
}
function case11(): string {
	const xs: number[] = [];
	const m = Math.max(...xs);
	return m === -Infinity ? 'empty' : String(m);
}
function case12(): string {
	return showM(ratioM(1, 2)) + showM(ratioM(1, 0)) + showM(ratioM(0, 0)) + showM(5);
}
function case13(): string {
	const s = new SN();
	const a = isNaN(s.mean) ? 'none' : 'x';
	s.add(3);
	s.add(4);
	return a + s.mean;
}
function case14(): string {
	return [new VO([]), new VO([1, 2])].map((v) => v.avg() || 0).join();
}
function case15(): string {
	const r = statsP([]);
	const q = statsP([2, 4]);
	return (Number.isNaN(r.mean) ? 'nan' : 'num') + r.n + q.mean + q.mean * 2;
}
function case16(): string {
	return rootsQ(1, -3, 2) + '|' + rootsQ(1, 0, 1);
}
function case17(): string {
	const pct = (a: number, b: number): string => {
		const p = Math.round((a / b) * 100);
		return isNaN(p) ? 'n/a' : p === Infinity ? 'inf' : p + '%';
	};
	return [pct(1, 3), pct(0, 0), pct(2, 0)].join();
}
function case18(): string {
	let t = 10;
	let n = 0;
	t /= n;
	if (!isFinite(t)) t = -1;
	return String(t);
}
function case19(): string {
	const a = [1, 0, 4].map((n) => 8 / n).filter((n) => isFinite(n));
	return a.join();
}
function case20(): string {
	const toNum = (s: string): number => Number(s);
	const add = (a: string, b: string): string => {
		const r = toNum(a) + toNum(b);
		return isNaN(r) ? 'NaN' : String(r);
	};
	return add('1', '2') + add('1', 'x');
}
function case21(): string {
	const v = Number('') || Number('x') || 7;
	return String(v);
}
function case22(): string {
	const speed = (d: number, t: number): number => {
		if (t === 0) return 0;
		return d / t;
	};
	return speed(5, 2) + ':' + speed(1, 0);
}
function case23(): string {
	const n = parseInt('12px', 10) || 0;
	const m = parseInt('px', 10) || 5;
	return n + ':' + m;
}
function case24(): string {
	const xs = [3, 1];
	const lo = Math.min(...xs);
	const hi = Math.max(...xs, 2);
	return lo + ':' + hi + ':' + (hi - lo) / 2;
}
function case25(): string {
	let worst = -Infinity;
	const rows: number[][] = [[1, 2], []];
	for (const r of rows) worst = Math.max(worst, ...r);
	return String(worst);
}
function case26(): string {
	const growth = (now: number, was: number): number | null => {
		const g = (now - was) / was;
		return Number.isFinite(g) ? g : null;
	};
	return [growth(3, 2), growth(1, 0), growth(0, 0)]
		.map((g) => (g === null ? 'null' : g.toFixed(1)))
		.join();
}
function case27(): string {
	const r = 10 % 0 || 3;
	const s = 7 % 4 || 9;
	return r + ':' + s;
}
function case28(): string {
	const m = 2 ** 2000;
	return String(m === Infinity) + String(isFinite(2 ** 10));
}
function case29(): string {
	return ['3', 'x', '1.5', '-2']
		.map((s) => {
			const q = parseQtyDx(s);
			return Number.isNaN(q) ? 'bad' : String(q);
		})
		.join();
}
function case30(): string {
	const toNum = (s: string): number => Number(s);
	const ns = ['1', 'x', '3'].map(toNum);
	const good = ns.filter((n) => !Number.isNaN(n));
	let s = 0;
	for (const g of ns) if (!isNaN(g)) s += g;
	return good.join() + s + ns.length;
}
function case31(): string {
	const out: number[] = [];
	for (const d of [1, 0, 2]) out.push(4 / d);
	return out.map((v) => (isFinite(v) ? v : -1)).join() + String(out[1] === Infinity);
}
function case32(): string {
	const rates = [2, 0];
	const sum = rates.reduce((a, r) => a + 1 / r, 0);
	return String(isFinite(sum)) + rates.every((r) => isFinite(1 / r));
}
function case33(): string {
	let f = 1;
	let i = 0;
	while (i < 200) {
		i++;
		f = f ** 2 + 1;
		if (f === Infinity) break;
	}
	return String(i);
}
function case34(): string {
	const x = 0 / 0;
	const y = 1 / 0;
	const z = -1 / 0;
	return `${x} ${y} ${z} ${x === x} ${x !== x} ${y > 5} ${z < 5}`;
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
