// Arrays that another object holds: a store into an item reaches the object.
class B { items: number[] = [1, 2]; }
function show(b: B): void { b.items[1] = 7; console.log(b.items[1]!); }
export function main(): void {
	const xs = [1, 2];
	const f = (): void => { xs[0] = 5; };
	f();
	console.log(xs[0]!);
	const g = (): (() => number) => { let k = 0; return () => { k++; xs[1] = 6 + k; return xs[1]!; }; };
	console.log(g()(), xs[1]!);
	const b: any = new B();
	console.log(b.items[1]);
	show(b);
	for (const x of [new B()]) { x.items[0] = 3; console.log(x.items[0]); }
}
