// An expression parser: a lexer as a generator, a tree of tagged records and a table of functions.
type Token =
	| { type: 'num'; value: number }
	| { type: 'op' | 'paren'; value: string }
	| { type: 'name'; value: string };
type Node =
	| { t: 'num'; v: number }
	| { t: 'var'; name: string }
	| { t: 'bin'; op: string; l: Node; r: Node }
	| { t: 'neg'; e: Node }
	| { t: 'call'; fn: string; args: Node[] };
const PREC: { [op: string]: [number, 'left' | 'right'] } = {
	'+': [1, 'left'],
	'-': [1, 'left'],
	'*': [2, 'left'],
	'/': [2, 'left'],
	'^': [4, 'right'],
};
const FNS: Record<string, (...xs: number[]) => number> = {
	max: Math.max,
	min: (...xs) => Math.min(...xs),
	sqrt: Math.sqrt,
	sum: (...xs) => xs.reduce((a, b) => a + b, 0),
	hyp: (a, b) => Math.sqrt(a! ** 2 + b! ** 2),
};
class SyntaxFault extends Error {
	constructor(
		public at: number,
		what: string,
	) {
		super(`${what} at ${at}`);
	}
}
function* lex(src: string): Generator<Token> {
	const re = /\s*(?:(\d+(?:\.\d+)?)|([a-z]\w*)|([-+*/^])|([(),]))/gy;
	while (re.lastIndex < src.trimEnd().length) {
		const at = re.lastIndex,
			m = re.exec(src);
		if (!m) throw new SyntaxFault(at, 'Unexpected text');
		const [, num, name, op, paren] = m;
		if (num !== undefined) yield { type: 'num', value: Number(num) };
		else if (name !== undefined) yield { type: 'name', value: name };
		else if (op) yield { type: 'op', value: op };
		else yield { type: 'paren', value: paren! };
	}
}
class Parser {
	private readonly tokens: Token[];
	private i = 0;
	constructor(src: string) {
		this.tokens = [...lex(src)];
	}
	private peek(): Token | undefined {
		return this.tokens[this.i];
	}
	private is(v: string): boolean {
		const t = this.peek();
		return t !== undefined && t.type !== 'num' && t.value === v;
	}
	private expect(v: string): void {
		if (!this.is(v)) throw new SyntaxFault(this.i, `Expected ${v}`);
		this.i++;
	}
	parse(): Node {
		const n = this.expr(0);
		if (this.peek()) throw new SyntaxFault(this.i, 'Extra input');
		return n;
	}
	private expr(min: number): Node {
		let l = this.unary();
		for (;;) {
			const t = this.peek();
			if (t?.type !== 'op') return l;
			const [p, side] = PREC[t.value]!;
			if (p < min) return l;
			this.i++;
			l = { t: 'bin', op: t.value, l, r: this.expr(side === 'left' ? p + 1 : p) };
		}
	}
	private unary(): Node {
		if (this.is('-')) {
			this.i++;
			return { t: 'neg', e: this.expr(3) };
		}
		return this.atom();
	}
	private atom(): Node {
		const t = this.tokens[this.i++];
		if (!t) throw new SyntaxFault(this.i - 1, 'Unexpected end');
		if (t.type === 'num') return { t: 'num', v: t.value };
		if (t.type === 'name') {
			if (!this.is('(')) return { t: 'var', name: t.value };
			this.i++;
			const args: Node[] = [];
			if (!this.is(')'))
				do args.push(this.expr(0));
				while (this.is(',') && ++this.i);
			this.expect(')');
			return { t: 'call', fn: t.value, args };
		}
		if (t.value !== '(') throw new SyntaxFault(this.i - 1, `Unexpected ${t.value}`);
		const n = this.expr(0);
		this.expect(')');
		return n;
	}
}
const evaluate = (n: Node, env: Readonly<Record<string, number>>): number => {
	switch (n.t) {
		case 'num':
			return n.v;
		case 'var': {
			const v = env[n.name];
			if (v === undefined) throw new ReferenceError(`${n.name} is not defined`);
			return v;
		}
		case 'neg':
			return -evaluate(n.e, env);
		case 'call': {
			const f = FNS[n.fn];
			if (!f) throw new TypeError(`No function ${n.fn}`);
			return f(...n.args.map((a) => evaluate(a, env)));
		}
		case 'bin': {
			const a = evaluate(n.l, env),
				b = evaluate(n.r, env);
			return n.op === '+'
				? a + b
				: n.op === '-'
					? a - b
					: n.op === '*'
						? a * b
						: n.op === '/'
							? a / b
							: a ** b;
		}
	}
};
const show = (n: Node): string =>
	n.t === 'num'
		? `${n.v}`
		: n.t === 'var'
			? n.name
			: n.t === 'neg'
				? `(- ${show(n.e)})`
				: n.t === 'call'
					? `${n.fn}[${n.args.map(show).join(' ')}]`
					: `(${n.op} ${show(n.l)} ${show(n.r)})`;
export function main(): void {
	const env = { x: 3, y: 4.5, zero: 0 };
	for (const src of [
		'1 + 2 * 3',
		'2 ^ 3 ^ 2',
		'-(x - 1) * 2',
		'-2 ^ 2',
		'max(1, x, y) - min(4, 2)',
		'hyp(x, 4) / 2',
		'sum() + sum(1,2,3)',
		'8 / zero',
		'(1 + 2',
		'1 $ 2',
		'foo(1)',
		'q + 1',
		'3 4',
		'10 - 4 - 3',
		'sqrt(16) * .5',
	]) {
		try {
			const ast = new Parser(src).parse();
			const v = evaluate(ast, env);
			console.log(src.padEnd(24, '.'), show(ast), Number.isFinite(v) ? v : 'not finite');
		} catch (e) {
			if (e instanceof SyntaxFault) console.log(src.padEnd(24, '.'), 'syntax:', e.message, e.at);
			else if (e instanceof Error) console.log(src.padEnd(24, '.'), e.name, e.message);
		}
	}
}
