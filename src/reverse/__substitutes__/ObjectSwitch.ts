// A switch over objects and classes, and === of an object and a value of any kind.
const a = { n: 1 };
const b = { n: 1 };
function which(x: object): string {
	switch (x) {
		case a:
			return 'a';
		case b:
			return 'b';
		default:
			return '?';
	}
}
function w2(x: unknown): number {
	switch (x) {
		case a:
			return 1;
		case 5:
			return 2;
		case null:
			return 3;
	}
	return 0;
}
function cases(): void {
	console.log(which(a), which(b), which({}), w2(a), w2(5), w2(null), w2('x'));
}

class P {
	constructor(readonly n: number) {}
}
const p = new P(1);
const q0 = { k: 1 };
const eq = (a: unknown, b: unknown): boolean => a === b;
function f(x: unknown): string {
	return [x === p, x !== p, x === q0, p === x].join();
}
function g(x: P | number | string | undefined): boolean {
	return x === p;
}
function find(l: P[], n: number): P | undefined {
	return l.find((x) => x.n === n);
}
function sameness(): void {
	console.log(f(p), f(q0), f(1), f('a'), f(null), f(undefined));
	console.log(
		g(p),
		g(3),
		g('s'),
		g(undefined),
		find([p], 1) === p,
		find([p], 2) === p,
		eq(p, p),
		eq(p, 1),
	);
}

abstract class Sh {
	abstract a(): number;
	copy(): Sh {
		return new (this.constructor as any)(this.a());
	}
}
class Ci extends Sh {
	constructor(readonly r = 1) {
		super();
	}
	a(): number {
		return this.r;
	}
}
class Sq extends Sh {
	constructor(readonly s = 1) {
		super();
	}
	a(): number {
		return this.s;
	}
}
class Big extends Sq {
	extra = 1;
}
const names = new Map<Function, string>([
	[Ci, 'circle'],
	[Sq, 'square'],
]);
const nm = (s: Sh): string => names.get(s.constructor) ?? 'unknown ' + s.constructor.name;
function kind(s: Sh): number {
	switch (s.constructor) {
		case Ci:
			return 1;
		case Big:
			return 2;
		default:
			return 0;
	}
}
const same = (a: Sh, b: Sh): boolean => a.constructor === b.constructor;
const isA = (a: Sh, k: new (...x: any[]) => Sh): boolean => a.constructor === k;
export function main(): void {
	cases();
	sameness();
	const l = [new Ci(2), new Sq(3), new Big(4)];
	for (const s of l) console.log(nm(s), kind(s), same(s, l[1]!), isA(s, Big), isA(s, Ci));
	const c = l[2]!.copy();
	console.log(c instanceof Big, c.a());
}
