// Loops whose end moves, whose variable is not whole, or whose step is a product.
function gH(from: number): string {
	const o: string[] = [];
	for (let x = from; x < 3; x++) o.push(String(x));
	return o.join();
}
type NK = { v: number; next: NK | null };
class NL {
	next?: NL;
	constructor(readonly v: number) {}
}
function limR(): number {
	return --kR;
}
let kR = 5;
class QT {
	items: number[] = [3];
	run(): string {
		let c = '';
		for (let i = 0; i < this.items.length; i++) {
			c += this.items[i];
			this.more(this.items[i]!);
		}
		return c;
	}
	more(n: number): void {
		if (n > 0) this.items.push(n - 1);
	}
}
function case1(): string {
	const o: string[] = [];
	for (let x = 0; x < 1; x += 0.25) o.push(String(x));
	return o.join();
}
function case2(): string {
	const o: string[] = [];
	for (let x = 5; x > 1; x /= 2) o.push(String(x));
	return o.join();
}
function case3(): string {
	const w = 5;
	const o: string[] = [];
	for (let x = w / 2; x < 5; x++) o.push(String(x));
	return o.join();
}
function case4(): string {
	const xs = [1.5, 2.5];
	const o: string[] = [];
	for (let x = xs[0]!; x < 4; x++) o.push(String(x));
	return o.join();
}
function case5(): string {
	const o: string[] = [];
	for (let x = 1; x < 1e12; x *= 1000) o.push(String(x));
	return o.join();
}
function case6(): string {
	const o: string[] = [];
	for (let i = 0, s = 0.5; i < 3; i++, s += 0.5) o.push(String(s));
	return o.join();
}
function case7(): string {
	return gH(0.5);
}
function case8(): string {
	const step = 0.1;
	const o: string[] = [];
	for (let x = 0; x < 0.35; x += step) o.push(x.toFixed(1));
	return o.join();
}
function case9(): string {
	const prev: Record<string, string | undefined> = { a: undefined, b: 'a' };
	const p: string[] = [];
	for (let n = prev['b']; n; n = prev[n]) p.push(n);
	return p.join();
}
function case10(): string {
	const l: NK = { v: 1, next: { v: 2, next: null } };
	let s = 0;
	for (let n: NK | null = l; n; n = n.next) s += n.v;
	return String(s);
}
function case11(): string {
	const l = new NL(1);
	l.next = new NL(2);
	let s = 0;
	for (let n: NL | undefined = l; n !== undefined; n = n.next) s += n.v;
	return String(s);
}
function case12(): string {
	const q = [3];
	const o: number[] = [];
	for (let i = 0; i < q.length; i++) {
		const n = q[i]!;
		o.push(n);
		if (n > 0) q.push(n - 1);
	}
	return o.join();
}
function case13(): string {
	let n = 5;
	let c = 0;
	for (let i = 0; i < n; i++) {
		c++;
		if (i % 2) n--;
	}
	return c + ':' + n;
}
function case14(): string {
	const xs = [1, 2, 2, 3];
	for (let i = 0; i < xs.length; i++)
		if (xs[i] === 2) {
			xs.splice(i, 1);
		}
	return xs.join();
}
function case15(): string {
	const o = { n: 4 };
	let c = 0;
	for (let i = 0; i < o.n; i++) {
		c++;
		o.n--;
	}
	return String(c);
}
function case16(): string {
	let s = 'ab';
	let c = 0;
	for (let i = 0; i < s.length; i++) {
		c++;
		if (c < 4) s += 'x';
	}
	return String(c);
}
function case17(): string {
	let c = 0;
	for (let i = 0; i < limR(); i++) c++;
	return String(c);
}
function case18(): string {
	const n = 5;
	const o: number[] = [];
	for (let i = 0; i < n / 2; i++) o.push(i);
	return o.join();
}
function case19(): string {
	return new QT().run();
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
}
