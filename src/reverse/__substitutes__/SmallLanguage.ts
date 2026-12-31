// Tokens, a tree and an interpreter for a small language.
type Token =
	| { kind: 'num'; value: number }
	| { kind: 'id'; name: string }
	| { kind: 'op'; op: string }
	| { kind: 'end' };
type Expr =
	| { t: 'num'; v: number }
	| { t: 'var'; n: string }
	| { t: 'bin'; op: string; l: Expr; r: Expr }
	| { t: 'call'; f: string; args: Expr[] }
	| { t: 'let'; n: string; v: Expr };
class Lexer {
	private pos = 0;
	constructor(private readonly src: string) {}
	next(): Token {
		while (/\s/.test(this.src[this.pos] ?? '')) this.pos++;
		const c = this.src[this.pos];
		if (c === undefined) return { kind: 'end' };
		const rest = this.src.slice(this.pos);
		const num = /^\d+(\.\d+)?/.exec(rest);
		if (num) {
			this.pos += num[0].length;
			return { kind: 'num', value: parseFloat(num[0]) };
		}
		const id = rest.match(/^[a-z_]\w*/i);
		if (id) {
			this.pos += id[0].length;
			return { kind: 'id', name: id[0] };
		}
		this.pos++;
		return { kind: 'op', op: c };
	}
}
class Parser {
	private tok: Token;
	private static readonly PREC: Record<string, number> = { '+': 1, '-': 1, '*': 2, '/': 2, '^': 3 };
	constructor(private lexer: Lexer) {
		this.tok = lexer.next();
	}
	private advance(): Token {
		const t = this.tok;
		this.tok = this.lexer.next();
		return t;
	}
	private isOp(op: string): boolean {
		return this.tok.kind === 'op' && this.tok.op === op;
	}
	private expect(op: string): void {
		if (!this.isOp(op)) throw new SyntaxError(`expected ${op} but got ${JSON.stringify(this.tok)}`);
		this.advance();
	}
	program(): Expr[] {
		const out: Expr[] = [];
		while (this.tok.kind !== 'end') {
			out.push(this.expr());
			if (this.isOp(';')) this.advance();
		}
		return out;
	}
	private expr(min = 0): Expr {
		let left = this.atom();
		if (left.t === 'var' && this.isOp('=')) {
			this.advance();
			return { t: 'let', n: left.n, v: this.expr() };
		}
		for (;;) {
			if (this.tok.kind !== 'op') break;
			const op = this.tok.op;
			const p = Parser.PREC[op];
			if (p === undefined || p <= min - (op === '^' ? 1 : 0)) break;
			this.advance();
			left = { t: 'bin', op, l: left, r: this.expr(p) };
		}
		return left;
	}
	private atom(): Expr {
		const t = this.advance();
		switch (t.kind) {
			case 'num':
				return { t: 'num', v: t.value };
			case 'id': {
				if (!this.isOp('(')) return { t: 'var', n: t.name };
				this.advance();
				const args: Expr[] = [];
				while (!this.isOp(')')) {
					args.push(this.expr());
					if (this.isOp(',')) this.advance();
				}
				this.expect(')');
				return { t: 'call', f: t.name, args };
			}
			case 'op':
				if (t.op === '(') {
					const e = this.expr();
					this.expect(')');
					return e;
				}
				if (t.op === '-') return { t: 'bin', op: '-', l: { t: 'num', v: 0 }, r: this.expr(2) };
		}
		throw new SyntaxError(`unexpected ${t.kind}`);
	}
}
const OPS: { [op: string]: (a: number, b: number) => number } = {
	'+': (a, b) => a + b,
	'-': (a, b) => a - b,
	'*': (a, b) => a * b,
	'/': (a, b) => a / b,
	'^': (a, b) => a ** b,
};
const FNS: Record<string, (...xs: number[]) => number> = {
	max: Math.max,
	sum: (...xs) => xs.reduce((a, b) => a + b, 0),
	sq: (x) => x * x,
};
function evaluate(e: Expr, env: Map<string, number>): number {
	switch (e.t) {
		case 'num':
			return e.v;
		case 'var': {
			const v = env.get(e.n);
			if (v === undefined) throw new ReferenceError(`${e.n} is not defined`);
			return v;
		}
		case 'bin':
			return OPS[e.op]!(evaluate(e.l, env), evaluate(e.r, env));
		case 'call': {
			const f = FNS[e.f];
			if (!f) throw new TypeError(`no ${e.f}`);
			return f(...e.args.map((a) => evaluate(a, env)));
		}
		case 'let': {
			const v = evaluate(e.v, env);
			env.set(e.n, v);
			return v;
		}
	}
}
const show = (e: Expr): string =>
	e.t === 'num'
		? `${e.v}`
		: e.t === 'var'
			? e.n
			: e.t === 'bin'
				? `(${show(e.l)}${e.op}${show(e.r)})`
				: e.t === 'call'
					? `${e.f}(${e.args.map(show).join(', ')})`
					: `${e.n}=${show(e.v)}`;
export function main(): void {
	const env = new Map<string, number>([['pi', 3]]);
	for (const src of [
		'1 + 2 * 3',
		'x = 4; x * (x - 1)',
		'2 ^ 3 ^ 2',
		'-x + sum(1, 2, sq(3))',
		'max(1, pi, 2) / 2',
		'y + 1',
		'(1 + ',
		'nope(1)',
		'10 - 3 - 2',
	]) {
		try {
			const ast = new Parser(new Lexer(src)).program();
			console.log(ast.map(show).join('; '), '=>', ast.map((e) => evaluate(e, env)).at(-1));
		} catch (err) {
			console.log(`${(err as Error).name}: ${(err as Error).message}`);
		}
	}
	console.log([...env.entries()].map(([k, v]) => `${k}=${v}`).join(' '));
}
