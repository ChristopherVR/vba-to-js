import { Lexer, TokenKind, type Token } from './lexer';
export type Node =
	| { t: 'num'; v: number }
	| { t: 'var'; name: string }
	| { t: 'neg'; e: Node }
	| { t: 'bin'; op: string; l: Node; r: Node }
	| { t: 'call'; f: string; args: Node[] };
const LEVELS: Record<string, [number, 'left' | 'right']> = {
	'+': [1, 'left'],
	'-': [1, 'left'],
	'*': [2, 'left'],
	'/': [2, 'left'],
	'%': [2, 'left'],
	'^': [4, 'right'],
};
const FUNCS: { [name: string]: (...xs: number[]) => number } = {
	max: Math.max,
	min: (...xs) => Math.min(...xs),
	abs: (x = 0) => Math.abs(x),
};
export function parse(src: string): Node {
	const tokens: Token[] = [...new Lexer(src)];
	let i = 0;
	const peek = () => tokens[i]!;
	const next = () => tokens[i++]!;
	const expect = (text: string) => {
		const t = next();
		if (t.text !== text)
			throw new SyntaxError(`expected ${text || 'end'} at ${t.at}, got ${t.text || 'end'}`);
	};
	const primary = (): Node => {
		const t = next();
		if (t.kind === TokenKind.Number) return { t: 'num', v: parseFloat(t.text) };
		if (t.kind === TokenKind.Name) {
			if (peek().text !== '(') return { t: 'var', name: t.text };
			next();
			const args: Node[] = [];
			if (peek().text !== ')')
				do args.push(expr(0));
				while (peek().text === ',' && next());
			expect(')');
			return { t: 'call', f: t.text, args };
		}
		if (t.text === '-') return { t: 'neg', e: expr(3) };
		if (t.text === '(') {
			const e = expr(0);
			expect(')');
			return e;
		}
		throw new SyntaxError(`unexpected ${t.text || 'end'} at ${t.at}`);
	};
	const expr = (min: number): Node => {
		let l = primary();
		for (;;) {
			const op = peek().text;
			const level = LEVELS[op];
			if (!level || level[0] < min) return l;
			next();
			const [p, side] = level;
			l = { t: 'bin', op, l, r: expr(side === 'left' ? p + 1 : p) };
		}
	};
	const e = expr(0);
	expect('');
	return e;
}
export const print = (n: Node): string => {
	switch (n.t) {
		case 'num':
			return String(n.v);
		case 'var':
			return n.name;
		case 'neg':
			return `(- ${print(n.e)})`;
		case 'bin':
			return `(${n.op} ${print(n.l)} ${print(n.r)})`;
		case 'call':
			return `(${[n.f, ...n.args.map(print)].join(' ')})`;
	}
};
export function evaluate(n: Node, env: Readonly<Record<string, number>>): number {
	switch (n.t) {
		case 'num':
			return n.v;
		case 'var':
			if (!(n.name in env)) throw new ReferenceError(n.name);
			return env[n.name]!;
		case 'neg':
			return -evaluate(n.e, env);
		case 'call': {
			const f = FUNCS[n.f];
			if (!f) throw new TypeError(`no function ${n.f}`);
			return f(...n.args.map((a) => evaluate(a, env)));
		}
		case 'bin': {
			const [a, b] = [evaluate(n.l, env), evaluate(n.r, env)];
			return { '+': a + b, '-': a - b, '*': a * b, '/': a / b, '%': a % b, '^': a ** b }[n.op]!;
		}
	}
}
