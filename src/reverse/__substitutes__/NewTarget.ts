// new.target and this.constructor
abstract class Shape {
	static count = 0;
	static readonly kind: string = 'shape';
	readonly name: string;
	constructor() {
		if (new.target === Shape) throw new Error('Shape is abstract');
		this.name = new.target.name;
		Shape.count++;
	}
	label(): string { return this.constructor.name + ':' + this.name; }
	isPlain(): boolean { return this.constructor === Square; }
	kindOf(): string { return (this.constructor as typeof Shape).kind; }
	area(): number { throw new Error('no area'); }
}
class Square extends Shape {
	constructor(readonly side: number) { super(); if (new.target !== Square) console.log('derived', new.target.name); }
	override area(): number { return this.side ** 2; }
}
class Tile extends Square { static override readonly kind = 'tile'; constructor() { super(3); } }
class Base {
	constructor() { if (new.target === Base) throw new TypeError('abstract!'); }
	clone(): Base { return new (this.constructor as any)(); }
}
class Impl extends Base { x = 5; }
function Legacy(): string { return new.target ? 'new' : 'plain'; }
export function main(): void {
	const s = new Square(2);
	const t = new Tile();
	console.log(s.label(), t.label(), s.isPlain(), t.isPlain(), t.area(), Shape.count);
	try { new (Shape as any)(); console.log('no'); } catch (e) { console.log((e as Error).message); }
	try { new Base(); console.log('no'); } catch (e) { console.log((e as Error).message, e instanceof TypeError); }
	const i = new Impl().clone() as Impl;
	console.log(i.x, i instanceof Impl, i.constructor === Impl, i.constructor.name, Tile.name);
	console.log((s.constructor as typeof Shape).name, s.kindOf(), t.kindOf());
	console.log(Legacy());
}
