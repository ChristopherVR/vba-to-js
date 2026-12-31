// Private members of another object of the class, and items that change places.
class Point {
	private hidden = 0;
	constructor(
		private readonly x: number,
		private y = 0,
		readonly tag: string | null = null,
	) {}
	equals(o: Point | null): boolean {
		return o !== null && this.x === o.x && this.y === o.y;
	}
	plus({ x, y }: Point): Point {
		return new Point(this.x + x, this.y + y);
	}
	static mid(a: Point, b: Point): Point {
		return new Point((a.x + b.x) / 2, (a.y + b.y) / 2);
	}
	private norm(): number {
		return this.x ** 2 + this.y ** 2;
	}
	less(o: Point): boolean {
		return this.norm() < o.norm();
	}
	touch(o: Point): number {
		o.hidden++;
		return o.hidden;
	}
	show(): string {
		const { x, y, tag } = this;
		return `${tag ?? 'p'}(${x},${y})`;
	}
}
abstract class Shape {
	protected constructor(protected size: number) {}
	bigger(o: Shape): boolean {
		return this.area() > o.area();
	}
	protected abstract area(): number;
	grow(from: Shape): this {
		this.size += from.size;
		return this;
	}
}
class Sq extends Shape {
	constructor(s: number) {
		super(s);
	}
	protected area(): number {
		return this.size ** 2;
	}
}
class Circle extends Shape {
	constructor(r: number) {
		super(r);
	}
	protected area(): number {
		return Math.round(Math.PI * this.size ** 2);
	}
	get r(): number {
		return this.size;
	}
}
class Node2<T> {
	private next: Node2<T> | null = null;
	constructor(private readonly value: T) {}
	add(v: T): this {
		let at: Node2<T> = this;
		while (at.next) at = at.next;
		at.next = new Node2(v);
		return this;
	}
	*walk(): Generator<T> {
		for (let at: Node2<T> | null = this; at; at = at.next) yield at.value;
	}
}
function swapAll(m: number[][]): void {
	for (let i = 0, j = m.length - 1; i < j; i++, j--) [m[i], m[j]] = [m[j]!, m[i]!];
	for (const r of m) if (r.length > 1) [r[0], r[r.length - 1]] = [r[r.length - 1]!, r[0]!];
}
export function main(): void {
	const p = new Point(1, 2),
		q = new Point(1, 2, 'q');
	console.log(
		p.equals(q),
		p.equals(null),
		p.plus(q).show(),
		Point.mid(p, new Point(3)).show(),
		p.less(q),
		p.less(new Point(5)),
		p.touch(q),
		p.touch(q),
		q.show(),
	);
	const s = new Sq(3),
		c = new Circle(2);
	console.log(s.bigger(c), c.bigger(s), c.grow(s).r, c.bigger(s));
	console.log([...new Node2('a').add('b').add('c').walk()].join('>'));
	const m = [[1, 2, 3], [4, 5], [6]];
	swapAll(m);
	console.log(m);
	const w = ['x', 'y', 'z'];
	[w[0], w[2]] = [w[2]!, w[0]!];
	let [a, b] = [1, 2];
	[a, b] = [b, a];
	console.log(w.join(''), a, b);
}
