// Inheritance, abstract members and enums with the names of inherited methods.
enum Act {
	Move,
	Stop,
	Area,
	Label,
}
abstract class Shape {
	static made = 0;
	protected constructor(protected label: string) {
		Shape.made++;
	}
	abstract area(): number;
	move(n: number): string {
		return `${this.label}+${n}`;
	}
	stop(): string {
		return 'stopped ' + this.label;
	}
	describe(): string {
		return `${this.label}: ${this.area().toFixed(2)}`;
	}
}
class Circle extends Shape {
	constructor(private r: number) {
		super('circle');
	}
	area() {
		return Math.PI * this.r ** 2;
	}
	act(a: Act): string {
		switch (a) {
			case Act.Move:
				return this.move(1);
			case Act.Stop:
				return super.stop() + '!';
			case Act.Area:
				return String(Math.round(this.area()));
			case Act.Label:
				return this.label;
		}
	}
}
class Ring extends Circle {
	constructor(
		r: number,
		private inner: number,
	) {
		super(r);
		this.label = 'ring';
	}
	override area() {
		return super.area() - Math.PI * this.inner ** 2;
	}
	override describe() {
		return `<${super.describe()}>`;
	}
	which() {
		return [Act.Move, Act.Stop, Act.Area, Act.Label].map((a) => this.act(a)).join('|');
	}
}
export function main(): void {
	const all: Shape[] = [new Circle(1), new Ring(3, 2)];
	for (const s of all)
		console.log(
			s.describe(),
			s instanceof Ring ? s.which() : s instanceof Circle ? s.act(Act.Stop) : '?',
		);
	console.log(Shape.made, Act[2]);
}
