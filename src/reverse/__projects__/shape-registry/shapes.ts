import { at, Base, plus, registry, type Point, type Shape } from './geometry';
export class Circle extends Base {
	readonly kind = 'circle';
	constructor(
		origin: Point,
		readonly r: number,
	) {
		super(origin);
	}
	area() {
		return Math.PI * this.r ** 2;
	}
	move(by: Partial<Point>) {
		return new Circle(plus(this.origin, by), this.r);
	}
	bounds(): [Point, Point] {
		return [
			plus(this.origin, { x: -this.r, y: -this.r }),
			plus(this.origin, { x: this.r, y: this.r }),
		];
	}
}
export class Rect extends Base {
	readonly kind: string;
	constructor(
		origin: Point,
		readonly w: number,
		readonly h = w,
	) {
		super(origin);
		this.kind = w === h ? 'square' : 'rect';
	}
	area() {
		return this.w * this.h;
	}
	move(by: Partial<Point>): Rect {
		return new Rect(plus(this.origin, by), this.w, this.h);
	}
	bounds(): [Point, Point] {
		return [this.origin, plus(this.origin, { x: this.w, y: this.h })];
	}
}
export class Group implements Shape {
	readonly kind = 'group';
	private readonly members: readonly Shape[];
	constructor(...members: Shape[]) {
		this.members = members;
	}
	area() {
		return this.members.reduce((s, m) => s + m.area(), 0);
	}
	move(by: Partial<Point>) {
		return new Group(...this.members.map((m) => m.move(by)));
	}
	bounds(): [Point, Point] {
		const all = this.members.flatMap((m) => m.bounds());
		const xs = all.map((p) => p.x),
			ys = all.map((p) => p.y);
		return [at(Math.min(...xs), Math.min(...ys)), at(Math.max(...xs), Math.max(...ys))];
	}
	toString() {
		return `[${this.members.join('; ')}]`;
	}
	*[Symbol.iterator]() {
		yield* this.members;
	}
}
export const shapes = registry<Shape>()
	.add('circle', (x = 0, y = 0, r = 1) => new Circle(at(x, y), r))
	.add('rect', (x = 0, y = 0, w = 1, h = w) => new Rect(at(x, y), w, h));
