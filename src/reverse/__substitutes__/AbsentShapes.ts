// An object that may be missing, handed to a function that says so.
interface Shape {
	readonly kind: string;
	area(): number;
}
class Sq implements Shape {
	readonly kind = 'sq';
	constructor(readonly w: number) {}
	area() {
		return this.w * this.w;
	}
}
const isShape = (s: Shape | undefined): s is Shape => s !== undefined;
function area(s: Shape | undefined | null): number {
	return s ? s.area() : -1;
}
const get = (k: number): Shape | undefined => (k > 0 ? new Sq(k) : undefined);
class Holder {
	held: Shape | undefined;
	constructor(s?: Shape) {
		this.held = s;
	}
	put(s: Shape | undefined) {
		this.held = s;
		return area(this.held);
	}
}
export function main(): void {
	const made = [1, 0, 3].map((k) => get(k));
	console.log(
		made.filter(isShape).length,
		made.map(area),
		made.map((m) => area(m)),
		area(made[1]),
		isShape(made[1]),
		isShape(made[0]),
	);
	const m = new Map<string, Shape>([['a', new Sq(2)]]);
	console.log(
		area(m.get('a')),
		area(m.get('b')),
		isShape(m.get('b')),
		new Holder(m.get('b')).held === undefined,
		new Holder(made[2]).put(made[1]),
	);
	const o: Record<string, Shape | undefined> = { x: new Sq(5) };
	for (const k of ['x', 'y']) console.log(k, area(o[k]), isShape(o[k]));
	const fs: ((s: Shape | undefined) => unknown)[] = [area, isShape];
	console.log(
		fs.map((f) => f(made[1])),
		fs.map((f) => f(made[0])),
	);
}
