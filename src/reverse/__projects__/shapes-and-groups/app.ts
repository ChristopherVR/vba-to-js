// Overloads, symbols of iteration, getters in interfaces, static blocks, generics with defaults.
interface Shape {
	readonly area: number;
	scale(k: number): Shape;
	readonly name: string;
}
class Rect implements Shape {
	static unit: Rect;
	static {
		Rect.unit = new Rect(1, 1);
	}
	constructor(
		readonly w: number,
		readonly h: number,
	) {}
	get area() {
		return this.w * this.h;
	}
	get name() {
		return this.w === this.h ? 'square' : 'rect';
	}
	scale(k: number) {
		return new Rect(this.w * k, this.h * k);
	}
}
class Circle implements Shape {
	constructor(private r: number) {}
	get area() {
		return Math.round(Math.PI * this.r ** 2 * 100) / 100;
	}
	readonly name = 'circle';
	scale(k: number): this {
		this.r *= k;
		return this;
	}
}
class Group implements Shape, Iterable<Shape> {
	readonly #all: Shape[];
	constructor(...all: Shape[]) {
		this.#all = all;
	}
	get area() {
		return this.#all.reduce((s, x) => s + x.area, 0);
	}
	get name() {
		return `[${this.#all.map((x) => x.name)}]`;
	}
	scale(k: number) {
		return new Group(...this.#all.map((x) => x.scale(k)));
	}
	*[Symbol.iterator]() {
		yield* this.#all;
	}
}
function size(x: string): number;
function size(x: readonly unknown[]): number;
function size(x: number, y: number): string;
function size(x: unknown, y?: number): number | string {
	return typeof x === 'string' || Array.isArray(x) ? x.length : `${x}x${y}`;
}
const isCircle = (s: Shape): s is Circle => s instanceof Circle;
type Keys<T> = { [K in keyof T]: T[K] extends number ? K : never }[keyof T];
const pluck = <T, K extends Keys<T> & keyof T>(xs: T[], k: K) => xs.map((x) => x[k]);
export function main(): void {
	const g = new Group(new Rect(2, 3), Rect.unit, new Circle(1));
	console.log(g.area, g.name, g.scale(2).area, g.area);
	for (const s of g) console.log(s.name, s.area, isCircle(s));
	console.log(
		[...g].filter(isCircle).length,
		size('abc'),
		size([1, 2]),
		size(3, 4),
		pluck(
			[
				{ a: 1, b: 'x' },
				{ a: 2, b: 'y' },
			],
			'a',
		),
	);
	const big = Object.assign(new Rect(5, 5), { label: 'big' });
	console.log(big.label, big.area, big instanceof Rect);
	const o = { ...new Rect(1, 2) };
	console.log(o);
}
