// A spreadsheet engine: a tokenizer, a Pratt parser, references, ranges, cycles and recalculation.
type Value = number | string | boolean;
type Expr =
	| { kind: 'num'; value: number }
	| { kind: 'str'; value: string }
	| { kind: 'ref'; name: string }
	| { kind: 'range'; from: string; to: string }
	| { kind: 'call'; name: string; args: Expr[] }
	| { kind: 'bin'; op: string; left: Expr; right: Expr }
	| { kind: 'neg'; of: Expr };
class FormulaError extends Error {
	constructor(readonly code: '#REF!' | '#DIV/0!' | '#NAME?' | '#CYCLE!' | '#VALUE!') {
		super(code);
	}
}
const POWER: Record<string, number> = {
	'=': 1,
	'<': 1,
	'>': 1,
	'&': 2,
	'+': 3,
	'-': 3,
	'*': 4,
	'/': 4,
	'^': 5,
};
function tokens(text: string): string[] {
	return text.match(/"[^"]*"|[A-Z]+\d+|[A-Z]+|\d+(?:\.\d+)?|[-+*\/^&=<>(),:]/g) ?? [];
}
class Parser {
	private at = 0;
	private readonly list: string[];
	constructor(text: string) {
		this.list = tokens(text);
	}
	parse(): Expr {
		const e = this.expr(0);
		if (this.at < this.list.length) throw new FormulaError('#NAME?');
		return e;
	}
	private next(): string {
		return this.list[this.at++] ?? '';
	}
	private peek(): string | undefined {
		return this.list[this.at];
	}
	private expr(min: number): Expr {
		let left = this.atom();
		for (;;) {
			const op = this.peek();
			const power = op === undefined ? undefined : POWER[op];
			if (op === undefined || power === undefined || power <= min) return left;
			this.at++;
			left = { kind: 'bin', op, left, right: this.expr(op === '^' ? power - 1 : power) };
		}
	}
	private atom(): Expr {
		const t = this.next();
		if (t === '-') return { kind: 'neg', of: this.expr(4) };
		if (t === '(') {
			const e = this.expr(0);
			if (this.next() !== ')') throw new FormulaError('#NAME?');
			return e;
		}
		if (/^\d/.test(t)) return { kind: 'num', value: parseFloat(t) };
		if (t.startsWith('"')) return { kind: 'str', value: t.slice(1, -1) };
		if (/^[A-Z]+\d+$/.test(t)) {
			if (this.peek() !== ':') return { kind: 'ref', name: t };
			this.at++;
			return { kind: 'range', from: t, to: this.next() };
		}
		if (/^[A-Z]+$/.test(t) && this.next() === '(') {
			const args: Expr[] = [];
			if (this.peek() !== ')')
				do args.push(this.expr(0));
				while (this.peek() === ',' && this.next());
			if (this.next() !== ')') throw new FormulaError('#NAME?');
			return { kind: 'call', name: t, args };
		}
		throw new FormulaError('#NAME?');
	}
}
const num = (v: Value): number => {
	const n =
		typeof v === 'number' ? v : typeof v === 'boolean' ? (v ? 1 : 0) : v === '' ? 0 : Number(v);
	if (Number.isNaN(n)) throw new FormulaError('#VALUE!');
	return n;
};
class Sheet {
	private readonly cells = new Map<string, string>();
	private readonly cache = new Map<string, Value | FormulaError>();
	private readonly busy = new Set<string>();
	evaluations = 0;
	set(name: string, text: string): this {
		this.cells.set(name, text);
		this.cache.clear();
		return this;
	}
	get(name: string): Value {
		const known = this.cache.get(name);
		if (known !== undefined) {
			if (known instanceof FormulaError) throw known;
			return known;
		}
		if (this.busy.has(name)) throw new FormulaError('#CYCLE!');
		this.busy.add(name);
		try {
			const v = this.compute(this.cells.get(name) ?? '');
			this.cache.set(name, v);
			return v;
		} catch (e) {
			if (e instanceof FormulaError) this.cache.set(name, e);
			throw e;
		} finally {
			this.busy.delete(name);
		}
	}
	show(name: string): string {
		try {
			const v = this.get(name);
			return typeof v === 'boolean' ? String(v).toUpperCase() : `${v}`;
		} catch (e) {
			return e instanceof FormulaError ? e.code : `?${(e as Error).message}`;
		}
	}
	private compute(text: string): Value {
		this.evaluations++;
		if (text.startsWith('=')) return this.value(new Parser(text.slice(1)).parse());
		return text !== '' && !isNaN(Number(text)) ? Number(text) : text;
	}
	private range(from: string, to: string): Value[] {
		const [, c1, r1] = /^([A-Z]+)(\d+)$/.exec(from)!;
		const m = /^([A-Z]+)(\d+)$/.exec(to);
		if (!m) throw new FormulaError('#REF!');
		const out: Value[] = [];
		for (let c = c1!.charCodeAt(0); c <= m[1]!.charCodeAt(0); c++)
			for (let r = +r1!; r <= +m[2]!; r++) out.push(this.get(String.fromCharCode(c) + r));
		return out;
	}
	private readonly functions: Record<string, (args: Value[]) => Value> = {
		SUM: (a) => a.reduce<number>((t, v) => t + num(v), 0),
		MAX: (a) => Math.max(...a.map(num)),
		COUNT: (a) => a.filter((v) => typeof v === 'number').length,
		LEN: ([a = '']) => String(a).length,
		UPPER: ([a = '']) => String(a).toUpperCase(),
	};
	private value(e: Expr): Value {
		switch (e.kind) {
			case 'num':
			case 'str':
				return e.value;
			case 'ref':
				return this.get(e.name);
			case 'neg':
				return -num(this.value(e.of));
			case 'range':
				throw new FormulaError('#VALUE!');
			case 'call': {
				if (e.name === 'IF') {
					const [test, yes, no] = e.args;
					return num(this.value(test!)) ? this.value(yes!) : no ? this.value(no) : false;
				}
				const f = this.functions[e.name];
				if (!f) throw new FormulaError('#NAME?');
				return f(
					e.args.flatMap((a) => (a.kind === 'range' ? this.range(a.from, a.to) : [this.value(a)])),
				);
			}
			case 'bin': {
				const l = this.value(e.left),
					r = this.value(e.right);
				switch (e.op) {
					case '+':
						return num(l) + num(r);
					case '-':
						return num(l) - num(r);
					case '*':
						return num(l) * num(r);
					case '/':
						if (num(r) === 0) throw new FormulaError('#DIV/0!');
						return num(l) / num(r);
					case '^':
						return num(l) ** num(r);
					case '&':
						return `${l}${r}`;
					case '=':
						return l === r;
					case '<':
						return num(l) < num(r);
					default:
						return num(l) > num(r);
				}
			}
		}
	}
}
export function main(): void {
	const s = new Sheet();
	s.set('A1', '2')
		.set('A2', '3.5')
		.set('A3', 'abc')
		.set('B1', '=A1+A2*2')
		.set('B2', '=-A1^2&"x"')
		.set('B3', '=SUM(A1:A2,10)*MAX(A1:A2)')
		.set('C1', '=A1/0')
		.set('C2', '=C1+1')
		.set('C3', '=D1')
		.set('D1', '=C3')
		.set('D2', '=IF(A1<3,UPPER(A3),B9)')
		.set('D3', '=FOO(1)')
		.set('E1', '=(1+2)*3-4/2')
		.set('E2', '=A3*2')
		.set('E3', '=2^3^2')
		.set('E4', '=COUNT(A1:A3)=2')
		.set('E5', '=LEN(A3)+')
		.set('E6', '=IF(0,1)');
	for (const r of [1, 2, 3, 4, 5, 6])
		console.log([...'ABCDE'].map((c) => s.show(c + r).padEnd(8)).join('|'));
	const before = s.evaluations;
	s.show('B3');
	console.log(s.evaluations - before, s.set('A1', '10').show('B1'), s.show('B3'));
}
