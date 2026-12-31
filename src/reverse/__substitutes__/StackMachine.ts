// A small language: tokens, a compiler to instructions, and the machine that runs them.
enum Op {
	Push,
	Add,
	Sub,
	Mul,
	Div,
	Load,
	Store,
	Jmp,
	Jz,
	Lt,
	Print,
	Halt,
}
type Ins = [Op, (number | string)?];
type Tok = { t: 'num'; v: number } | { t: 'id'; v: string } | { t: 'op'; v: string };
const lex = (src: string): Tok[] => {
	const out: Tok[] = [];
	const re = /\s*(?:(\d+(?:\.\d+)?)|([a-z]\w*)|(.))/gy;
	let m: RegExpExecArray | null;
	while ((m = re.exec(src)) !== null) {
		if (m[1] !== undefined) out.push({ t: 'num', v: +m[1] });
		else if (m[2]) out.push({ t: 'id', v: m[2] });
		else if (m[3]!.trim()) out.push({ t: 'op', v: m[3]! });
	}
	return out;
};
class Compiler {
	private pos = 0;
	readonly code: Ins[] = [];
	constructor(private readonly toks: Tok[]) {}
	private peek(): Tok | null {
		return this.toks[this.pos] ?? null;
	}
	private take(v?: string): Tok {
		const t = this.peek();
		if (!t || (v !== undefined && t.v !== v))
			throw new SyntaxError(`expected ${v ?? 'token'} at ${this.pos}, got ${t?.v ?? 'end'}`);
		this.pos++;
		return t;
	}
	private is(v: string): boolean {
		return this.peek()?.v === v;
	}
	program(): this {
		while (this.peek()) this.stmt();
		this.code.push([Op.Halt]);
		return this;
	}
	private stmt(): void {
		if (this.is('while')) {
			this.take();
			const top = this.code.length;
			this.expr();
			const jz = this.code.length;
			this.code.push([Op.Jz]);
			this.take('{');
			while (!this.is('}')) this.stmt();
			this.take('}');
			this.code.push([Op.Jmp, top]);
			this.code[jz] = [Op.Jz, this.code.length];
			return;
		}
		if (this.is('print')) {
			this.take();
			this.expr();
			this.code.push([Op.Print]);
		} else {
			const n = this.take();
			if (n.t !== 'id') throw new SyntaxError(`bad name ${n.v}`);
			this.take('=');
			this.expr();
			this.code.push([Op.Store, n.v]);
		}
		this.take(';');
	}
	private expr(): void {
		this.sum();
		if (this.is('<')) {
			this.take();
			this.sum();
			this.code.push([Op.Lt]);
		}
	}
	private sum(): void {
		this.term();
		for (let o = this.peek(); o?.v === '+' || o?.v === '-'; o = this.peek()) {
			this.take();
			this.term();
			this.code.push([o.v === '+' ? Op.Add : Op.Sub]);
		}
	}
	private term(): void {
		this.atom();
		while (this.is('*') || this.is('/')) {
			const o = this.take().v;
			this.atom();
			this.code.push([o === '*' ? Op.Mul : Op.Div]);
		}
	}
	private atom(): void {
		const t = this.take();
		if (t.t === 'num') this.code.push([Op.Push, t.v]);
		else if (t.t === 'id') this.code.push([Op.Load, t.v]);
		else if (t.v === '(') {
			this.expr();
			this.take(')');
		} else throw new SyntaxError(`unexpected ${t.v}`);
	}
}
function exec(code: readonly Ins[], limit = 1000): { out: number[]; steps: number } {
	const st: number[] = [];
	const vars = new Map<string, number>();
	const out: number[] = [];
	let pc = 0,
		steps = 0;
	const bin = (f: (a: number, b: number) => number): void => {
		const b = st.pop()!,
			a = st.pop()!;
		st.push(f(a, b));
	};
	for (;;) {
		if (++steps > limit) throw new RangeError('too many steps');
		const [op, arg] = code[pc++]!;
		switch (op) {
			case Op.Push:
				st.push(arg as number);
				break;
			case Op.Add:
				bin((a, b) => a + b);
				break;
			case Op.Sub:
				bin((a, b) => a - b);
				break;
			case Op.Mul:
				bin((a, b) => a * b);
				break;
			case Op.Div:
				bin((a, b) => a / b);
				break;
			case Op.Lt:
				bin((a, b) => (a < b ? 1 : 0));
				break;
			case Op.Load: {
				const v = vars.get(arg as string);
				if (v === undefined) throw new ReferenceError(`${arg} is not set`);
				st.push(v);
				break;
			}
			case Op.Store:
				vars.set(arg as string, st.pop()!);
				break;
			case Op.Jmp:
				pc = arg as number;
				break;
			case Op.Jz:
				if (st.pop() === 0) pc = arg as number;
				break;
			case Op.Print:
				out.push(st.pop()!);
				break;
			case Op.Halt:
				return { out, steps };
		}
	}
}
export function main(): void {
	for (const src of [
		'a = 1; while a < 100 { print a; a = a * (1 + 1); }',
		'print 7 / 2 - 1;',
		'x = 3',
		'print y;',
		'3 = 4;',
		'while 1 { a = 1; }',
		'print (1 + 2;',
	])
		try {
			const c = new Compiler(lex(src)).program().code;
			const r = exec(c);
			console.log(r.out.join(','), r.steps, c.length);
		} catch (e) {
			const x = e as Error;
			console.log(`${x.name}: ${x.message}`);
		}
	console.log(
		new Compiler(lex('b = 2; print b;'))
			.program()
			.code.map(([o, a], i) => `${i} ${Op[o]}${a === undefined ? '' : ' ' + a}`)
			.join(' | '),
	);
}
