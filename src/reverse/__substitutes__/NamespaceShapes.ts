// Namespaces with classes, an inner one, one in two parts, and what they use around them.
const base = 10;
let hits = 0;
function touch() {
	hits++;
	return base;
}
// Shapes in the plane.
export namespace Shapes {
	export interface Shape {
		area(): number;
		readonly kind: Kind;
	}
	export enum Kind {
		Round = 'round',
		Square = 'square',
	}
	let made = 0;
	/** A circle. */
	export class Circle implements Shape {
		readonly kind = Kind.Round;
		constructor(readonly r: number) {
			made++;
		}
		area(): number {
			return Math.round(3 * this.r * this.r) + touch();
		}
	}
	export class Box implements Shape {
		readonly kind = Kind.Square;
		constructor(
			readonly w: number,
			readonly h = w,
		) {
			made++;
		}
		area() {
			return this.w * this.h;
		}
	}
	export const unit: Shape = new Box(1);
	export function total(...xs: Shape[]): number {
		return xs.reduce((s, x) => s + x.area(), 0);
	}
	export function count() {
		return made;
	}
	export namespace Util {
		export const twice = (n: number) => n * 2;
		export function big(s: Shape) {
			return twice(s.area()) > base;
		}
	}
}
export namespace Shapes {
	export const extra = Shapes.unit.area() + 1;
}
export function main(): void {
	const c = new Shapes.Circle(2);
	const xs: Shapes.Shape[] = [c, new Shapes.Box(2, 3), Shapes.unit];
	console.log(
		Shapes.total(...xs),
		Shapes.count(),
		hits,
		xs.map((x) => x.kind),
		Shapes.Util.big(c),
		Shapes.Util.twice(4),
		Shapes.extra,
		c.kind === Shapes.Kind.Round,
	);
}
