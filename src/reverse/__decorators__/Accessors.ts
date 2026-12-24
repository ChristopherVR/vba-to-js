// Decorators of accessors, fields, accessor fields and classes.
const registry = new Map<string, number>();
const order: string[] = [];
function clamp(min: number, max: number) {
	return function (target: (this: any, v: number) => void, _context: ClassSetterDecoratorContext) {
		return function (this: any, v: number) { target.call(this, Math.min(max, Math.max(min, v))); };
	};
}
function shout(target: (this: any) => string, context: ClassGetterDecoratorContext) {
	return function (this: any): string { return `${String(context.name)}=${target.call(this).toUpperCase()}`; };
}
function doubled(_value: undefined, context: ClassFieldDecoratorContext) {
	order.push('field ' + String(context.name));
	return function (this: any, initial: number) { return initial * 2; };
}
const withDefault = (fallback: string) => (_: undefined, _c: ClassFieldDecoratorContext) => (initial: string) => initial ?? fallback;
function watched<T>(target: ClassAccessorDecoratorTarget<any, T>, context: ClassAccessorDecoratorContext): ClassAccessorDecoratorResult<any, T> {
	const { get, set } = target;
	return {
		get() { return get.call(this); },
		set(value: T) { console.log('set', context.name, value); set.call(this, value); },
		init(value: T) { console.log('init', context.name, value); return value; },
	};
}
function positive({ set }: ClassAccessorDecoratorTarget<any, number>, _c: ClassAccessorDecoratorContext) {
	return { set(this: any, v: number) { set.call(this, v < 0 ? 0 : v); } };
}
function sealed(constructor: Function, context: ClassDecoratorContext) {
	Object.seal(constructor);
	Object.seal(constructor.prototype);
	registry.set(String(context.name), registry.size);
}
function versioned(version: number) {
	return function <T extends new (...args: any[]) => any>(Base: T, _c: ClassDecoratorContext) {
		return class extends Base {
			version = version;
			constructor(...args: any[]) { super(...args); console.log('made v' + version, args.length); }
			describe(): string { return 'v' + this.version + ' ' + super.describe(); }
		};
	};
}
@sealed
class Box {
	#width = 1;
	@doubled size = 4;
	@withDefault('none') label!: string;
	@watched accessor depth = 7;
	@watched @positive accessor low = 1;
	accessor plain = 'p';
	static accessor made = 0;
	get width(): number { return this.#width; }
	@clamp(0, 10) set width(v: number) { this.#width = v; }
	@shout get title(): string { return 'box ' + this.#width; }
}
@sealed @versioned(3)
class Report {
	constructor(readonly name: string, readonly pages = 1) {}
	describe(): string { return this.name + '/' + this.pages; }
}
export function main(): void {
	const b = new Box();
	b.width = 50;
	console.log(b.width, b.title, b.size, b.label);
	b.width = -5;
	console.log(b.width);
	b.depth = 9;
	b.low = -4;
	console.log(b.depth, b.low, b.plain);
	b.plain = 'q';
	Box.made++;
	console.log(b.plain, Box.made, [...registry.keys()].join(), order.join());
	const r = new Report('annual', 5);
	console.log(r.describe(), r instanceof Report);
}
