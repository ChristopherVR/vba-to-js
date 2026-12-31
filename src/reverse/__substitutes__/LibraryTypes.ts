// Types that the library of TypeScript declares, which VBA has nothing like.
function last11(xs: ArrayLike<number>): number {
	return xs[xs.length - 1]!;
}
const OPT11: Intl.NumberFormatOptions = { minimumFractionDigits: 1 };
function make22(n: number): { n: number; s: string } {
	return { n, s: 'x' + n };
}
type Made22 = ReturnType<typeof make22>;
function show22(m: ReturnType<typeof make22>): string {
	return m.s + m.n;
}
class Pt33 {
	constructor(readonly x = 1) {}
	get twice(): number {
		return this.x * 2;
	}
}
function use33(p: InstanceType<typeof Pt33>): number {
	return p.twice;
}
type Kind44 = Exclude<'a' | 'b' | 'c', 'a'>;
const k44: Record<Kind44, number> = { b: 1, c: 2 };
function up44(s: string): Uppercase<string> {
	return s.toUpperCase() as Uppercase<string>;
}
function key55(o: Record<string, number>, k: PropertyKey): number {
	return o[k as string] ?? -1;
}
let timer55: ReturnType<typeof setTimeout> | undefined;
function case1(): string {
	return (
		last11([1, 2, 3]) +
		(2.25).toLocaleString('en-US', { minimumFractionDigits: 1 }) +
		Object.keys(OPT11).join()
	);
}
function case2(): string {
	const m: Made22 = make22(3);
	const l: ReturnType<typeof make22>[] = [m, make22(4)];
	return show22(m) + l.map(show22).join();
}
function case3(): string {
	const p: InstanceType<typeof Pt33> = new Pt33(4);
	return String(use33(p) + p.x);
}
function case4(): string {
	const k: Kind44 = 'c';
	return k44[k] + up44('q') + Object.keys(k44).length;
}
function case5(): string {
	timer55 = undefined;
	const n: Number = 4;
	const s: String = 'ab';
	return key55({ a: 2 }, 'a') + key55({}, 'b') + (timer55 === undefined ? 'u' : 't') + n + s.length;
}
export function main(): void {
	console.log(case1());
	console.log(case2());
	console.log(case3());
	console.log(case4());
	console.log(case5());
}
