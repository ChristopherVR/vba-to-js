// Class expressions, classes and enums inside functions, and objects with methods and accessors.
const Point = class {
	constructor(
		public x: number,
		public y: number,
	) {}
	sum(): number {
		return this.x + this.y;
	}
};
export function main(): void {
	class Box {
		constructor(public w: number) {}
		area(): number {
			return this.w * this.w;
		}
	}
	enum Level {
		Low = 1,
		High = 5,
	}
	const base = 10;
	const counter = {
		n: 0,
		name: 'c',
		inc() {
			this.n += base;
			return this.n;
		},
		get twice() {
			return this.n * 2;
		},
		set value(v: number) {
			this.n = v;
		},
	};
	counter.inc();
	console.log(counter.inc(), counter.twice, counter.name);
	counter.value = 3;
	console.log(counter.n, new Box(4).area(), Level.High, new Point(1, 2).sum());
}
