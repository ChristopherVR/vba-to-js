// Method decorators: a wrapper, a factory, state, several of them, and what they do once.
const calls: string[] = [];
function logged(target: (this: any, ...args: any[]) => any, context: ClassMethodDecoratorContext) {
	const methodName = String(context.name);
	function replacementMethod(this: any, ...args: any[]) {
		console.log(`enter ${methodName} ${args.length}`);
		const result = target.call(this, ...args);
		console.log(`exit ${methodName}`);
		return result;
	}
	return replacementMethod;
}
const times = (n: number, label = 'x') => (target: Function, context: ClassMethodDecoratorContext) => {
	calls.push(label + '@' + String(context.name));
	return function (this: unknown, ...args: any[]) {
		let last: any;
		for (let i = 0; i < n; i++) last = target.apply(this, args);
		return last;
	};
};
function counted(target: any, { name, kind }: ClassMethodDecoratorContext) {
	let count = 0;
	calls.push(kind + String(name));
	return function (this: any, ...args: any[]) { count++; console.log(String(name) + '#' + count); return target.apply(this, args); };
}
function memo<T extends (...args: any[]) => any>(target: T, _context: ClassMethodDecoratorContext): T {
	const cache = new Map<string, any>();
	return function (this: any, ...args: any[]) {
		const key = args.join(',');
		if (cache.has(key)) return cache.get(key);
		const value = target.apply(this, args);
		cache.set(key, value);
		return value;
	} as T;
}
function register(_target: Function, context: ClassMethodDecoratorContext) {
	if (context.kind !== 'method') throw new Error('methods only');
	calls.push(`${context.kind}:${String(context.name)}:${context.static}`);
}
function bound(_target: Function, context: ClassMethodDecoratorContext) {
	const name = context.name;
	context.addInitializer(function (this: any) { this[name] = this[name].bind(this); });
}
class Calc {
	total = 0;
	constructor(readonly start: number) { this.total = start; }
	@logged
	add(a: number, b: number): number { this.total += a + b; return this.total; }
	@times(3, 'three')
	bump(by: number): void { this.total += by; }
	@counted @logged
	name(): string { return 'calc' + this.start; }
	@memo
	slow(n: number): number { console.log('slow', n); return n * 2 + this.start; }
	@register @bound
	plain(): string { return 'plain'; }
	@register
	static make(n: number): Calc { return new Calc(n); }
}
class More extends Calc {
	@logged
	override add(a: number, b: number): number { return super.add(a, b) * 2; }
}
export function main(): void {
	console.log(calls.join(' '));
	const c = Calc.make(1);
	console.log(c.add(2, 3), c.total);
	c.bump(10);
	console.log(c.total, c.name(), c.name());
	console.log(c.slow(4), c.slow(4), c.slow(5), c.plain());
	console.log(new More(5).add(1, 1));
}
