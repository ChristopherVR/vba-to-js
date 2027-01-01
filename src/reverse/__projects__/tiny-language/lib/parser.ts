export type Node =
	| { kind: 'num'; value: number }
	| { kind: 'str'; value: string }
	| { kind: 'var'; name: string }
	| { kind: 'bin'; op: string; left: Node; right: Node }
	| { kind: 'neg'; arg: Node }
	| { kind: 'set'; name: string; value: Node; fresh: boolean }
	| { kind: 'print'; arg: Node }
	| { kind: 'if'; test: Node; then: Node; else?: Node }
	| { kind: 'while'; test: Node; body: Node }
	| { kind: 'block'; body: Node[] };
const LEVELS = [
	['<', '>'],
	['+', '-'],
	['*', '/'],
] as const;
export function parse(src: string): Node {
	const toks = [...src.matchAll(/\s*(?:(\d+)|"([^"]*)"|([a-z]+)|(.))/gy)].map((m) => ({
		num: m[1],
		str: m[2],
		word: m[3],
		sym: m[4],
	}));
	let i = 0;
	const is = (s: string) => toks[i]?.sym === s || toks[i]?.word === s;
	const eat = (s: string) => {
		if (!is(s)) throw new SyntaxError(`expected ${s} at ${i}`);
		i++;
	};
	const take = (s: string) => is(s) && !!++i;
	const name = () => {
		const w = toks[i]?.word;
		if (!w) throw new SyntaxError(`name expected at ${i}`);
		i++;
		return w;
	};
	const level = (n: number): Node => {
		const ops: readonly string[] | undefined = LEVELS[n];
		if (!ops) return unary();
		let left = level(n + 1);
		for (let op = toks[i]?.sym; op && ops.includes(op); op = toks[i]?.sym) {
			i++;
			left = { kind: 'bin', op, left, right: level(n + 1) };
		}
		return left;
	};
	const unary = (): Node => {
		if (take('-')) return { kind: 'neg', arg: unary() };
		if (take('(')) {
			const e = level(0);
			eat(')');
			return e;
		}
		const t = toks[i];
		if (t?.num) {
			i++;
			return { kind: 'num', value: +t.num };
		}
		if (t?.str !== undefined) {
			i++;
			return { kind: 'str', value: t.str };
		}
		return { kind: 'var', name: name() };
	};
	const block = (): Node => {
		eat('{');
		const body: Node[] = [];
		while (!take('}')) body.push(statement());
		return { kind: 'block', body };
	};
	function statement(): Node {
		if (take('print')) {
			const arg = level(0);
			eat(';');
			return { kind: 'print', arg };
		}
		if (take('if')) {
			eat('(');
			const test = level(0);
			eat(')');
			const then = block();
			return { kind: 'if', test, then, ...(take('else') && { else: block() }) };
		}
		if (take('while')) {
			eat('(');
			const test = level(0);
			eat(')');
			return { kind: 'while', test, body: block() };
		}
		const fresh = take('let');
		const n = name();
		eat('=');
		const value = level(0);
		eat(';');
		return { kind: 'set', name: n, value, fresh };
	}
	const body: Node[] = [];
	while (i < toks.length) body.push(statement());
	return { kind: 'block', body };
}
