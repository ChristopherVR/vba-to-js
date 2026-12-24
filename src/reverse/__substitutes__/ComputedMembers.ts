// Members named by expressions whose value the program says.
const PREFIX = 'get';
const COUNT = `${PREFIX}Count` as const;
const NAME = `${PREFIX}Name` as const;
const MAKE = 'make' as const;
const Names = { total: 'total', step: 'do-step' } as const;
enum Slot { First = 'first', Second = 'second' }
enum Level { Low = 1, High }
const tag = Symbol('tag');
const hidden: unique symbol = Symbol();
class Box {
	static [COUNT] = 0;
	static [MAKE](n: number): Box { return new Box(n); }
	[Slot.First] = 'one';
	readonly ['a b']: number = 7;
	[Level.High]: string = 'high';
	[tag] = 'tagged';
	constructor(private n: number) { Box[COUNT]++; }
	[NAME](): string { return 'box' + this.n; }
	get [Names.total](): number { return this.n * 2; }
	set [Names.total](v: number) { this.n = v / 2; }
	[Names.step](by: number): number { this.n += by; return this.n; }
	'say hi'() { return 'hi ' + this['a b']; }
	[hidden]() { return this[tag] + '!'; }
	call() { return this[hidden]() + this[Slot.First] + this[Level.High]; }
}
class Child extends Box {
	override [Names.step](by: number): number { return super[Names.step](by * 10); }
	override [hidden]() { return 'sub ' + super[hidden](); }
}
export function main(): void {
	console.log(dyn());
	const b = Box.make(4);
	console.log(b.getName(), b[Names.total], b['do-step'](3), b['say hi']());
	b[Names.total] = 20;
	b[tag] = 'other';
	console.log(b.total, b.call(), b[hidden](), Box.getCount);
	const s = new Child(1);
	console.log(s['do-step'](2), s.call(), b.first, s[Slot.First]);
	const key = 'total';
	console.log(b[key]);
	const o = { [Names.step](n: number) { return n + 1; }, ['x1']: 5, get 'a b'(): number { return this.x1; } };
	console.log(o['do-step'](1), o.x1, o['a b']);
	const plain = { 'a-b': 1, [Names.total]: 2 };
	console.log(plain['a-b'], plain[Names.total], plain.total);
}
export function dyn(): string {
	const b = Box.make(1);
	let out = '';
	for (const k of ['first', 'a b'] as const) out += k.length;
	const f = 'first' as 'first' | 'total';
	const g = [f, 'total'][0] as 'first';
	b[g] = 'z';
	out += b[g];
	return out;
}
