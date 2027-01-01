// A lexer and a JSON-like parser with positions in its errors.
type J = null | boolean | number | string | J[] | { [k: string]: J };
class ParseError extends SyntaxError {
	constructor(
		m: string,
		readonly line: number,
		readonly col: number,
	) {
		super(`${m} at ${line}:${col}`);
	}
}
class Parser {
	private i = 0;
	constructor(private readonly s: string) {}
	static parse(s: string): J {
		const p = new Parser(s);
		const v = p.value();
		p.ws();
		if (p.i < s.length) p.fail('trailing');
		return v;
	}
	private fail(m: string): never {
		const before = this.s.slice(0, this.i).split('\n');
		throw new ParseError(m, before.length, before[before.length - 1]!.length + 1);
	}
	private ws() {
		while (' \n\t'.includes(this.s[this.i] ?? 'x')) this.i++;
	}
	private eat(c: string) {
		this.ws();
		if (this.s[this.i] !== c) return false;
		this.i++;
		return true;
	}
	private need(c: string) {
		if (!this.eat(c)) this.fail(`expected ${c}`);
	}
	private value(): J {
		this.ws();
		const c = this.s[this.i];
		if (c === '{') return this.object();
		if (c === '[') {
			this.i++;
			const out: J[] = [];
			if (this.eat(']')) return out;
			do out.push(this.value());
			while (this.eat(','));
			this.need(']');
			return out;
		}
		if (c === '"') return this.text();
		const m = /^(?:true|false|null|-?\d+(?:\.\d+)?)/.exec(this.s.slice(this.i));
		if (!m) return this.fail('unexpected');
		this.i += m[0].length;
		switch (m[0]) {
			case 'true':
				return true;
			case 'false':
				return false;
			case 'null':
				return null;
			default:
				return Number(m[0]);
		}
	}
	private text(): string {
		this.i++;
		let out = '';
		for (;;) {
			const c = this.s[this.i++];
			if (c === undefined) this.fail('open text');
			if (c === '"') return out;
			if (c === '\\') {
				const e = this.s[this.i++]!;
				out += ({ n: '\n', t: '\t' } as Record<string, string>)[e] ?? e;
			} else out += c;
		}
	}
	private object() {
		this.need('{');
		const o: { [k: string]: J } = {};
		if (this.eat('}')) return o;
		do {
			this.ws();
			const k = this.text();
			this.need(':');
			o[k] = this.value();
		} while (this.eat(','));
		this.need('}');
		return o;
	}
}
export function main(): void {
	const v = Parser.parse('{ "a": [1, -2.5, true], "b": { "c": null, "d": "x\\ny" }, "e": [] }');
	console.log(JSON.stringify(v), (v as any).b.d.length);
	for (const bad of ['[1, 2', '{"a" 1}', '[1]\n  x', '"abc', '?'])
		try {
			Parser.parse(bad);
		} catch (e) {
			if (e instanceof ParseError)
				console.log(e.message, e.line, e.col, e instanceof SyntaxError, e.name);
		}
}
