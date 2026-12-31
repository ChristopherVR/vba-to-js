// Hooks with optional parts, in classes and in objects.
interface Hook<T> {
	name: string;
	priority?: number;
	before?(x: T): T;
	after?(x: T): void;
}
interface Plugin extends Hook<string> {
	version: string;
	enabled?: boolean;
}
class Pipeline {
	private hooks: Hook<string>[] = [];
	use(h: Hook<string>): this {
		this.hooks.push(h);
		this.hooks.sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
		return this;
	}
	run(x: string): string {
		let cur = x;
		for (const h of this.hooks) if (h.before) cur = h.before(cur);
		for (const h of [...this.hooks].reverse()) h.after?.(cur);
		return cur;
	}
	names(): string[] {
		return this.hooks.map((h) => h.name);
	}
}
class Upper implements Hook<string> {
	name = 'upper';
	priority = 5;
	before(x: string) {
		return x.toUpperCase();
	}
}
class Count implements Plugin {
	readonly name = 'count';
	version = '1.2';
	seen = 0;
	after(x: string): void {
		this.seen += x.length;
	}
}
export function main(): void {
	const c = new Count();
	const p = new Pipeline()
		.use(c)
		.use(new Upper())
		.use({ name: 'trim', priority: 9, before: (x) => x.trim() });
	p.use({
		name: 'log',
		after(x) {
			console.log('after', x);
		},
	});
	console.log(p.run('  hello '), p.names().join('>'), c.seen);
	const list: Plugin[] = [c, { name: 'x', version: '2', enabled: true }];
	for (const q of list)
		console.log(q.name, q.version, q.enabled ?? 'unset', q.priority === undefined);
}
