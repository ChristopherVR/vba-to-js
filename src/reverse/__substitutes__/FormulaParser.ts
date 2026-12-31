// A formula parser with a visitor object: a table of functions called by key.
enum T {
	Num = 'num',
	Id = 'id',
	Op = 'op',
	End = 'end',
}
interface Tok {
	t: T;
	v: string;
	at: number;
}
type Expr =
	| { k: 'num'; v: number }
	| { k: 'var'; name: string }
	| { k: 'bin'; op: string; l: Expr; r: Expr }
	| { k: 'call'; fn: string; args: Expr[] }
	| { k: 'neg'; e: Expr };
class Lexer {
	private i = 0;
	constructor(private readonly s: string) {}
	*[Symbol.iterator](): Generator<Tok> {
		while (this.i < this.s.length) {
			const c = this.s[this.i]!;
			const at = this.i;
			if (/\s/.test(c)) {
				this.i++;
				continue;
			}
			if (/[\d.]/.test(c)) {
				let v = '';
				while (/[\d.]/.test(this.s[this.i] ?? '')) v += this.s[this.i++];
				yield { t: T.Num, v, at };
			} else if (/[a-z_]/i.test(c)) {
				let v = '';
				while (/\w/.test(this.s[this.i] ?? '')) v += this.s[this.i++];
				yield { t: T.Id, v, at };
			} else {
				this.i++;
				yield { t: T.Op, v: c, at };
			}
		}
		yield { t: T.End, v: '', at: this.i };
	}
}
class Parser {
	private readonly toks: Tok[];
	private p = 0;
	static readonly prec: Record<string, number> = { '+': 1, '-': 1, '*': 2, '/': 2, '^': 3 };
	constructor(src: string) {
		this.toks = [...new Lexer(src)];
	}
	private get cur(): Tok {
		return this.toks[this.p]!;
	}
	private eat(v?: string): Tok {
		const t = this.cur;
		if (v !== undefined && t.v !== v)
			throw new SyntaxError(`expected '${v}' at ${t.at}, got '${t.v || 'end'}'`);
		this.p++;
		return t;
	}
	parse(): Expr {
		const e = this.expr(0);
		if (this.cur.t !== T.End) throw new SyntaxError(`unexpected '${this.cur.v}' at ${this.cur.at}`);
		return e;
	}
	private expr(min: number): Expr {
		let l = this.unary();
		for (;;) {
			const op = this.cur.v;
			const pr = this.cur.t === T.Op ? Parser.prec[op] : undefined;
			if (pr === undefined || pr < min) return l;
			this.eat();
			l = { k: 'bin', op, l, r: this.expr(op === '^' ? pr : pr + 1) };
		}
	}
	private unary(): Expr {
		if (this.cur.v === '-') {
			this.eat();
			return { k: 'neg', e: this.unary() };
		}
		return this.atom();
	}
	private atom(): Expr {
		const t = this.eat();
		if (t.t === T.Num) return { k: 'num', v: parseFloat(t.v) };
		if (t.t === T.Id) {
			if (this.cur.v !== '(') return { k: 'var', name: t.v };
			this.eat('(');
			const args: Expr[] = [];
			while ((this.cur.v as string) !== ')') {
				args.push(this.expr(0));
				if ((this.cur.v as string) === ',') this.eat();
				else break;
			}
			this.eat(')');
			return { k: 'call', fn: t.v, args };
		}
		if (t.v === '(') {
			const e = this.expr(0);
			this.eat(')');
			return e;
		}
		throw new SyntaxError(`unexpected '${t.v || 'end'}' at ${t.at}`);
	}
}
type Visitor<R> = { [K in Expr['k']]: (e: Extract<Expr, { k: K }>) => R };
const visit = <R>(e: Expr, v: Visitor<R>): R => (v[e.k] as (x: Expr) => R)(e);
const FNS: Record<string, (...a: number[]) => number> = {
	max: Math.max,
	sqrt: Math.sqrt,
	avg: (...a) => a.reduce((x, y) => x + y, 0) / a.length,
};
const evaluate = (e: Expr, env: ReadonlyMap<string, number>): number =>
	visit<number>(e, {
		num: (n) => n.v,
		var: (n) => {
			const v = env.get(n.name);
			if (v === undefined) throw new ReferenceError(n.name);
			return v;
		},
		neg: (n) => -evaluate(n.e, env),
		call: (n) => {
			const f = FNS[n.fn];
			if (!f) throw new TypeError(`${n.fn} is not a function`);
			return f(...n.args.map((a) => evaluate(a, env)));
		},
		bin: (n) => {
			const l = evaluate(n.l, env),
				r = evaluate(n.r, env);
			switch (n.op) {
				case '+':
					return l + r;
				case '-':
					return l - r;
				case '*':
					return l * r;
				case '/':
					return l / r;
				default:
					return l ** r;
			}
		},
	});
const show = (e: Expr): string =>
	visit<string>(e, {
		num: (n) => String(n.v),
		var: (n) => n.name,
		neg: (n) => `(-${show(n.e)})`,
		call: (n) => `${n.fn}(${n.args.map(show).join(', ')})`,
		bin: (n) => `(${show(n.l)} ${n.op} ${show(n.r)})`,
	});
export function main(): void {
	const env = new Map([
		['x', 3],
		['y', 4],
	]);
	for (const src of [
		'1 + 2 * 3',
		'2 ^ 3 ^ 2',
		'-x + sqrt(x*x + y*y)',
		'max(1, avg(2, 4, 9), x) / 2',
		'(1 + 2',
		'1 $ 2',
		'z * 2',
		'foo(1)',
		'',
		'10 - 4 - 3',
	]) {
		try {
			const e = new Parser(src).parse();
			console.log(show(e), '=', evaluate(e, env));
		} catch (err) {
			const x = err as Error;
			console.log(`${x.name}: ${x.message}`);
		}
	}
}
