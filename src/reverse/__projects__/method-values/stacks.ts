class Stack<T> {
	private a: T[] = [];
	push = (...xs: T[]): number => this.a.push(...xs);
	pop(): T | undefined {
		return this.a.pop();
	}
	peek(): T | undefined {
		return this.a[this.a.length - 1];
	}
	get size(): number {
		return this.a.length;
	}
	map<U>(f: (x: T, i: number) => U): U[] {
		return this.a.map(f);
	}
}
const api = {
	base: '/v1',
	get(p: string) {
		return this.base + p;
	},
	post: (p: string, b?: object) => p + (b ? JSON.stringify(b) : ''),
};
export function stacks(): void {
	const s = new Stack<number>();
	const { push } = s;
	push(1, 2);
	push(3);
	const pk = s.peek.bind(s);
	console.log(s.size, pk(), s.pop(), pk());
	[7, 8].forEach((x) => s.push(x));
	console.log(s.map(String).join(''));
	const { post } = api;
	console.log(api.get('/u'), post('/x', { a: 1 }), ['/a', '/b'].map(api.get, api).join());
	const ops = { inc: (n: number) => n + 1, dbl: (n: number) => n * 2 };
	const { inc, dbl } = ops;
	console.log([inc, dbl, Math.sqrt].map((f) => f(4)).join());
	for (const k of Object.keys(ops) as (keyof typeof ops)[]) console.log(k, ops[k](5));
}
