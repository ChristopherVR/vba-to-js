// Undefined given to a parameter that has no default: of a method, a constructor, an interface and a function.
class A11 {
	d(value: unknown): string {
		return typeof value;
	}
	two(a: string | undefined, b: number): string {
		return (a ?? 'none') + b;
	}
	static s(v: number | undefined): string {
		return v === undefined ? 'u' : 'n';
	}
}
class B22 {
	v: string;
	constructor(x: string | undefined) {
		this.v = x ?? 'def';
	}
}
interface C33 {
	go(x: unknown): string;
}
class D33 implements C33 {
	go(x: unknown): string {
		return x === undefined ? 'u' : 'v';
	}
}
const f44 = (x: unknown): string => typeof x;
function f55(a: number | undefined, b?: number, c = 3): string {
	return [a === undefined, b === undefined, c].join();
}
function case1(): string {
	const a = new A11();
	return a.d(undefined) + a.two(undefined, 1) + A11.s(undefined);
}
function case2(): string {
	return new B22(undefined).v;
}
function case3(): string {
	const c: C33 = new D33();
	return c.go(undefined);
}
function case4(): string {
	const g = f44;
	const h = (y?: number): string => typeof y;
	return f44(undefined) + g(undefined) + h(undefined) + h();
}
function case5(): string {
	return f55(undefined, undefined, undefined) + f55(1, undefined, 4) + f55(undefined);
}
export function main(): void {
	console.log(case1());
	console.log(case2());
	console.log(case3());
	console.log(case4());
	console.log(case5());
}
