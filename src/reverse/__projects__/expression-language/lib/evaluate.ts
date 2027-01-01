import { Kind, lex, type Token } from './lexer';
import { err, ok, type Result } from './result';
export type Value = number | string | boolean | null;
type Env = Record<string, Value | ((...a: Value[]) => Value)>;
const LEVELS: string[][] = [
	['||'],
	['&&'],
	['==', '!='],
	['<', '>', '<=', '>='],
	['+', '-'],
	['*', '/', '%'],
];
const OPS: Record<string, (a: any, b: any) => Value> = {
	'+': (a, b) => a + b,
	'-': (a, b) => a - b,
	'*': (a, b) => a * b,
	'/': (a, b) => a / b,
	'%': (a, b) => a % b,
	'==': (a, b) => a === b,
	'!=': (a, b) => a !== b,
	'<': (a, b) => a < b,
	'>': (a, b) => a > b,
	'<=': (a, b) => a <= b,
	'>=': (a, b) => a >= b,
};
class Parser {
	private readonly toks: Token[];
	private i = 0;
	constructor(
		src: string,
		private readonly env: Env,
	) {
		this.toks = [...lex(src)];
	}
	run(): Value {
		const v = this.ternary();
		if (this.peek().kind !== Kind.End) throw new SyntaxError('Extra ' + this.peek().text);
		return v;
	}
	private peek(): Token {
		return this.toks[this.i]!;
	}
	private take(text: string): boolean {
		if (this.peek().text !== text || this.peek().kind !== Kind.Op) return false;
		this.i++;
		return true;
	}
	private ternary(): Value {
		const c = this.level(0);
		if (!this.take('?')) return c;
		const a = this.ternary();
		if (!this.take(':')) throw new SyntaxError('Missing :');
		const b = this.ternary();
		return c ? a : b;
	}
	private level(n: number): Value {
		if (n === LEVELS.length) return this.unary();
		let l = this.level(n + 1);
		for (let op; (op = LEVELS[n]!.find((o) => this.take(o))) !== undefined;) {
			const r = this.level(n + 1);
			l = op === '||' ? l || r : op === '&&' ? l && r : OPS[op]!(l, r);
		}
		return l;
	}
	private unary(): Value {
		if (this.take('-')) return -(this.unary() as number);
		return this.atom();
	}
	private atom(): Value {
		const t = this.peek();
		this.i++;
		if (t.kind === Kind.Num) return Number(t.text);
		if (t.kind === Kind.Str) return t.text.slice(1, -1).replace(/\\(.)/g, '$1');
		if (t.text === '(') {
			const v = this.ternary();
			if (!this.take(')')) throw new SyntaxError('Missing )');
			return v;
		}
		if (t.kind === Kind.Id) {
			const held = this.env[t.text];
			if (held === undefined) throw new ReferenceError(t.text + ' is not defined');
			if (typeof held !== 'function') return held;
			const args: Value[] = [];
			if (!this.take('(')) throw new SyntaxError('Missing (');
			while (!this.take(')')) {
				args.push(this.ternary());
				this.take(',');
			}
			return held(...args);
		}
		throw new SyntaxError(`Unexpected ${t.text || 'end'}`);
	}
}
export function evaluate(src: string, env: Env = {}): Result<Value> {
	try {
		return ok(new Parser(src, env).run());
	} catch (e) {
		return err(`${(e as Error).name}: ${(e as Error).message}`);
	}
}
