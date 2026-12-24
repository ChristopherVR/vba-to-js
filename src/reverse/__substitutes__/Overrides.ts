// Overridden accessors, inherited constructors, and static members changed from outside.
class Shape {
	protected sides: number;
	constructor(sides = 3) {
		this.sides = sides;
	}
	set count(v: number) {
		this.sides = v;
	}
	get count(): number {
		return this.sides;
	}
	same(o: Shape): boolean {
		return o.count === this.sides;
	}
	clone(): Shape {
		return new Shape(this.sides);
	}
}
class Square extends Shape {
	constructor() {
		super(4);
	}
	override set count(v: number) {
		super.count = v * 2;
	}
	override get count(): number {
		return super.count;
	}
}
class Tri extends Shape {}
class Cfg {
	static #n = 1;
	static next(): number {
		return Cfg.#n++;
	}
	static get peek(): number {
		return this.#n;
	}
	static set peek(v: number) {
		this.#n = v;
	}
	static total = [1, 2, 3].reduce((a, b) => a + b, 0);
}
function build(k: number): Shape {
	if (k === 4) return new Square();
	return new Tri();
}
export function main(): void {
	const s = new Square();
	s.count = 5;
	console.log(s.count, new Tri().count, s.same(build(4)), build(3).clone().count);
	const list: Shape[] = [];
	list.push(new Square(), new Tri());
	console.log(list.map((x) => x.count).join(','), list.length);
	console.log(Cfg.next(), Cfg.next(), Cfg.peek, Cfg.total);
	Cfg.peek = 10;
	Cfg.peek += 5;
	console.log(Cfg.next(), Cfg.peek);
	const byName: Record<string, Shape> = { a: new Tri() };
	console.log(byName['a']!.count);
	let best: Shape | null = null;
	for (const x of list) if (!best || x.count > best.count) best = x;
	console.log(best!.count, best instanceof Square);
}
