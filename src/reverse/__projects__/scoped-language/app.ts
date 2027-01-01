// A tokenizer, a recursive parser with a union of nodes, and an evaluator with scopes.
type Node =
	| { k: 'num'; v: number }
	| { k: 'var'; n: string }
	| { k: 'bin'; op: string; l: Node; r: Node }
	| { k: 'let'; n: string; v: Node; in: Node }
	| { k: 'fn'; p: string; b: Node }
	| { k: 'call'; f: Node; a: Node };
type Value = number | ((v: Value) => Value);
class Scope {
	constructor(
		private readonly vars: ReadonlyMap<string, Value> = new Map(),
		private readonly up?: Scope,
	) {}
	get(n: string): Value {
		const v = this.vars.get(n);
		if (v !== undefined) return v;
		if (!this.up) throw new ReferenceError(n);
		return this.up.get(n);
	}
	with(n: string, v: Value): Scope {
		return new Scope(new Map([[n, v]]), this);
	}
}
const PREC: Record<string, number> = { '+': 1, '-': 1, '*': 2, '/': 2 };
class Parser {
	private at = 0;
	private readonly toks: string[];
	constructor(src: string) {
		this.toks = src.match(/[a-z]+|\d+|=>|[-+*/()=]/g) ?? [];
	}
	private peek = () => this.toks[this.at];
	private next(): string {
		const t = this.toks[this.at++];
		if (t === undefined) throw new SyntaxError('end');
		return t;
	}
	private eat(t: string): void {
		const g = this.next();
		if (g !== t) throw new SyntaxError(`want ${t}, got ${g}`);
	}
	parse(min = 0): Node {
		let l = this.applied();
		for (let op = this.peek(); op && (PREC[op] ?? -1) > min; op = this.peek()) {
			this.next();
			l = { k: 'bin', op, l, r: this.parse(PREC[op]!) };
		}
		return l;
	}
	private applied(): Node {
		let f = this.atom();
		while (this.peek() === '(') {
			this.next();
			const a = this.parse();
			this.eat(')');
			f = { k: 'call', f, a };
		}
		return f;
	}
	private atom(): Node {
		const t = this.next();
		if (t === '(') {
			const e = this.parse();
			this.eat(')');
			return e;
		}
		if (/^\d/.test(t)) return { k: 'num', v: +t };
		if (t === 'let') {
			const n = this.next();
			this.eat('=');
			const v = this.parse();
			this.eat('in');
			return { k: 'let', n, v, in: this.parse() };
		}
		if (this.peek() === '=>') {
			this.next();
			return { k: 'fn', p: t, b: this.parse() };
		}
		return { k: 'var', n: t };
	}
}
function ev(n: Node, s: Scope): Value {
	switch (n.k) {
		case 'num':
			return n.v;
		case 'var':
			return s.get(n.n);
		case 'let':
			return ev(n.in, s.with(n.n, ev(n.v, s)));
		case 'fn':
			return (v) => ev(n.b, s.with(n.p, v));
		case 'call': {
			const f = ev(n.f, s);
			if (typeof f !== 'function') throw new TypeError('not a function');
			return f(ev(n.a, s));
		}
		case 'bin': {
			const [a, b] = [ev(n.l, s), ev(n.r, s)] as [number, number];
			return n.op === '+' ? a + b : n.op === '-' ? a - b : n.op === '*' ? a * b : a / b;
		}
	}
}
export function main(): void {
	for (const src of [
		'1 + 2 * 3 - 4',
		'let x = 5 in x * x',
		'let add = a => b => a + b in add(3)(4)',
		'let f = n => n * 2 in f(f(5)) / 4',
		'2(3)',
		'y + 1',
		'(1',
		'let twice = f => x => f(f(x)) in twice(n => n + 10)(1)',
	])
		try {
			console.log(`${src} = ${ev(new Parser(src).parse(), new Scope())}`);
		} catch (e) {
			console.log(src, '->', e instanceof Error ? `${e.name}: ${e.message}` : e);
		}
}
