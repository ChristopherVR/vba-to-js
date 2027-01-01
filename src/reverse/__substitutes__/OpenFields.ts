// Functions held in fields without a type.
class Hold {
	private f: any;
	private g;
	constructor(f: any, g: (n: number) => number) {
		this.f = f;
		this.g = g;
	}
	run(n: number): number {
		return this.f(n) + this.g(n);
	}
}
export function main(): void {
	console.log(
		new Hold(
			(n: number) => n + 1,
			(n) => n * 2,
		).run(3),
	);
	const o: { f: any } = { f: (s: string) => s + '!' };
	console.log(o.f('a'));
}
