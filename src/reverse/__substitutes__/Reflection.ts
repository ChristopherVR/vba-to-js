// Reflect, globalThis, weak references and code in constant texts.
class Point { constructor(public x: number, public y: number) {} sum(): number { return this.x + this.y; } }
const cache = new WeakMap<Point, string>();
const seen = new WeakSet<Point>();
function two(a: number, b: number): number { return a - b; }
export function main(): void {
	(globalThis as any).counter = 1;
	(globalThis as any).counter += 2;
	console.log((globalThis as any).counter, globalThis.Math.max(1, 4), globalThis.parseInt('12'));
	const o: Record<string, any> = { a: 1 };
	Reflect.set(o, 'b', 2);
	console.log(Reflect.get(o, 'b'), Reflect.has(o, 'a'), Reflect.ownKeys(o).length, Reflect.set(o, 'c', 3), o.c);
	console.log(Reflect.deleteProperty(o, 'a'), Reflect.has(o, 'a'));
	console.log(Reflect.apply(two, undefined, [5, 3]), Reflect.construct(Point, [1, 2]).x);
	const p = new Point(3, 4);
	console.log(Reflect.apply(p.sum, p, []));
	const ref = new WeakRef(p);
	console.log(ref.deref()?.x, ref.deref() !== undefined);
	cache.set(p, 'cached'); seen.add(p);
	console.log(cache.get(p), cache.has(new Point(3, 4)), seen.has(p));
	console.log(eval('1 + 2 * 3'), eval('p.x' + ' + 1'));
	eval('let q = 4; console.log(q * 2);');
	const f = new Function('a', 'b', 'return a * b');
	console.log(f(6, 7));
	const g = Function('return 5');
	console.log(g());
}
