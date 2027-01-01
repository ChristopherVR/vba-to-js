export interface Point {
	x: number;
	y: number;
}
export interface Shape {
	readonly kind: string;
	area(): number;
	move(by: Partial<Point>): Shape;
	bounds(): [Point, Point];
}
export const at = (x = 0, y = 0): Point => ({ x, y });
export const plus = (a: Point, b: Partial<Point>): Point => ({
	x: a.x + (b.x ?? 0),
	y: a.y + (b.y ?? 0),
});
export abstract class Base implements Shape {
	abstract readonly kind: string;
	protected constructor(protected readonly origin: Point) {}
	abstract area(): number;
	abstract move(by: Partial<Point>): Shape;
	abstract bounds(): [Point, Point];
	toString(): string {
		return `${this.kind}@${this.origin.x},${this.origin.y}=${Math.round(this.area() * 100) / 100}`;
	}
}
export function registry<T>() {
	const makers = new Map<string, (...n: number[]) => T>();
	return {
		add(name: string, make: (...n: number[]) => T) {
			makers.set(name, make);
			return this;
		},
		make(text: string): T | undefined {
			const [name = '', ...rest] = text.split(/[\s,]+/);
			return makers.get(name)?.(...rest.map(Number));
		},
		get names() {
			return [...makers.keys()].sort();
		},
	};
}
