import { Scope, show, truthy, type Fn, type Value } from './scope';
import { tokenize, type Kind, type Token } from './tokens';
type Run = (s: Scope) => Value;
class Return {
	constructor(readonly value: Value) {}
}
const LEVELS: string[][] = [
	['||'],
	['&&'],
	['==', '!='],
	['<', '>', '<=', '>='],
	['+', '-'],
	['*', '/', '%'],
];
const apply: Record<string, (a: Value, b: Value) => Value> = {
	'==': (a, b) => a === b,
	'!=': (a, b) => a !== b,
	'<': (a, b) => (a as number) < (b as number),
	'>': (a, b) => (a as number) > (b as number),
	'<=': (a, b) => (a as number) <= (b as number),
	'>=': (a, b) => (a as number) >= (b as number),
	'+': (a, b) =>
		typeof a === 'string' || typeof b === 'string'
			? show(a) + show(b)
			: (a as number) + (b as number),
	'-': (a, b) => (a as number) - (b as number),
	'*': (a, b) => (a as number) * (b as number),
	'/': (a, b) => (a as number) / (b as number),
	'%': (a, b) => (a as number) % (b as number),
};
export class Interpreter {
	readonly out: string[] = [];
	private tokens: Token[] = [];
	private at = 0;
	readonly globals = new Scope();
	constructor(extra: Record<string, Fn> = {}) {
		this.globals.define('print', (...xs) => {
			this.out.push(xs.map(show).join(' '));
			return null;
		});
		for (const [k, f] of Object.entries(extra)) this.globals.define(k, f);
	}
	run(source: string): this {
		this.tokens = [...tokenize(source)];
		this.at = 0;
		const all: Run[] = [];
		while (!this.is('end')) all.push(this.statement());
		for (const r of all) r(this.globals);
		return this;
	}
	private get now() {
		return this.tokens[this.at]!;
	}
	private is(kind: Kind, text?: string) {
		return this.now.kind === kind && (text === undefined || this.now.text === text);
	}
	private take(text: string): boolean {
		if (this.now.kind === 'end' || this.now.text !== text) return false;
		this.at++;
		return true;
	}
	private need(text: string) {
		if (!this.take(text))
			throw new SyntaxError(
				`line ${this.now.line}: expected ${text}, got ${this.now.text || 'end'}`,
			);
	}
	private name() {
		if (!this.is('name')) throw new SyntaxError(`line ${this.now.line}: name`);
		return this.tokens[this.at++]!.text;
	}
	private block(): Run {
		this.need('{');
		const all: Run[] = [];
		while (!this.take('}')) all.push(this.statement());
		return (s) => {
			const inner = new Scope(s);
			for (const r of all) r(inner);
			return null;
		};
	}
	private statement(): Run {
		if (this.is('punct', '{')) return this.block();
		if (this.take('let')) {
			const n = this.name();
			this.need('=');
			const e = this.expression();
			this.need(';');
			return (s) => s.define(n, e(s));
		}
		if (this.take('if')) {
			this.need('(');
			const c = this.expression();
			this.need(')');
			const a = this.statement();
			const b = this.take('else') ? this.statement() : null;
			return (s) => (truthy(c(s)) ? a(s) : b ? b(s) : null);
		}
		if (this.take('while')) {
			this.need('(');
			const c = this.expression();
			this.need(')');
			const body = this.statement();
			return (s) => {
				let n = 0;
				while (truthy(c(s))) {
					if (++n > 1000) throw new RangeError('loop');
					body(s);
				}
				return null;
			};
		}
		if (this.take('return')) {
			const e = this.is('punct', ';') ? null : this.expression();
			this.need(';');
			return (s) => {
				throw new Return(e ? e(s) : null);
			};
		}
		if (this.take('fn')) {
			const n = this.name(),
				f = this.lambda();
			return (s) => s.define(n, f(s));
		}
		const e = this.expression();
		this.need(';');
		return e;
	}
	private lambda(): Run {
		const params: string[] = [];
		this.need('(');
		while (!this.take(')')) {
			params.push(this.name());
			this.take(',');
		}
		const body = this.block();
		return (s) =>
			(...args) => {
				const inner = new Scope(s);
				params.forEach((p, i) => inner.define(p, args[i] ?? null));
				try {
					body(inner);
				} catch (e) {
					if (e instanceof Return) return e.value;
					throw e;
				}
				return null;
			};
	}
	private expression(): Run {
		const left = this.binary(0);
		if (!this.is('punct', '=')) return left;
		const n = this.tokens[this.at - 1]!;
		if (n.kind !== 'name') throw new SyntaxError(`line ${n.line}: target`);
		this.at++;
		const right = this.expression();
		return (s) => s.set(n.text, right(s));
	}
	private binary(level: number): Run {
		const ops = LEVELS[level];
		if (!ops) return this.unary();
		let left = this.binary(level + 1);
		while (this.now.kind === 'punct' && ops.includes(this.now.text)) {
			const op = this.tokens[this.at++]!.text,
				a = left,
				b = this.binary(level + 1);
			left =
				op === '&&'
					? (s) => {
							const x = a(s);
							return truthy(x) ? b(s) : x;
						}
					: op === '||'
						? (s) => {
								const x = a(s);
								return truthy(x) ? x : b(s);
							}
						: (s) => apply[op]!(a(s), b(s));
		}
		return left;
	}
	private unary(): Run {
		if (this.take('-')) {
			const e = this.unary();
			return (s) => -(e(s) as number);
		}
		if (this.take('!')) {
			const e = this.unary();
			return (s) => !truthy(e(s));
		}
		let e = this.primary();
		while (this.take('(')) {
			const args: Run[] = [],
				f = e;
			while (!this.take(')')) {
				args.push(this.expression());
				this.take(',');
			}
			e = (s) => {
				const g = f(s);
				if (typeof g !== 'function') throw new TypeError(`${show(g)} is not a function`);
				return g(...args.map((a) => a(s)));
			};
		}
		return e;
	}
	private primary(): Run {
		const t = this.now;
		if (this.take('fn')) return this.lambda();
		if (this.take('(')) {
			const e = this.expression();
			this.need(')');
			return e;
		}
		this.at++;
		switch (t.kind) {
			case 'number': {
				const n = Number(t.text);
				return () => n;
			}
			case 'text': {
				const x = JSON.parse(t.text) as string;
				return () => x;
			}
			case 'name': {
				if (t.text === 'nil') return () => null;
				if (t.text === 'true' || t.text === 'false') return () => t.text === 'true';
				return (s) => s.get(t.text);
			}
			default:
				throw new SyntaxError(`line ${t.line}: unexpected ${t.text || 'end'}`);
		}
	}
}
