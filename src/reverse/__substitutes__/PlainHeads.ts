// Heads that VBA has no form for: `this` with a type, a pattern in `catch`; and classes whose names
// are words of VBA, which still show their own names.
class CodeError extends Error {
	constructor(
		message: string,
		readonly code = 7,
	) {
		super(message);
		this.name = 'CodeError';
	}
}
abstract class Shape {
	static count = 0;
	static #known = new Map<string, Shape>();
	static find(name: string): Shape | undefined {
		return Shape.#known.get(name);
	}
	constructor(protected readonly label: string) {
		Shape.count++;
		Shape.#known.set(label, this);
	}
	abstract area(): number;
	describe(this: Shape): string {
		return `${this.constructor.name} ${this.label} ${this.area().toFixed(1)}`;
	}
}
class Circle extends Shape {
	constructor(
		label: string,
		readonly r = 1,
	) {
		super(label);
	}
	override area(): number {
		return Math.PI * this.r * this.r;
	}
	override describe(): string {
		return super.describe() + '!';
	}
}
class Collection {
	size = 2;
}
interface Button {
	label: string;
	click(this: Button, n: number): string;
}
const button: Button = {
	label: 'ok',
	click(this: Button, n) {
		return this.label + n;
	},
};
type Plain = (this: void, a: number) => number;
const twice: Plain = (a) => a * 2;
function next(this: void, a: number): number {
	return a + 1;
}
function check(n: number): number {
	if (n < 1) throw new CodeError(`bad ${n}`, n);
	return n;
}

export function main(): void {
	const message = 'outer';
	try {
		check(0);
	} catch ({ message, code = 1 }: any) {
		console.log(message, code);
	}
	for (const n of [1, -1])
		try {
			console.log(check(n));
		} catch ({ message: text }: any) {
			console.log(text, message);
		}
	try {
		throw [1, 2];
	} catch ([a, b]: any) {
		console.log(a, b);
	}
	console.log(button.click(3), twice(4), next(1));
	const c: object = new Circle('a', 2);
	console.log(Shape.find('a')?.describe(), Shape.find('b')?.describe() ?? 'none', Shape.count);
	console.log(c.constructor.name, Circle.name, c.constructor === Circle, c instanceof Circle);
	console.log(new Collection(), [new Collection()], new Collection().constructor.name);
}
