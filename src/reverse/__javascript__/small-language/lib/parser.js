'use strict';
const lex = require('./lexer');
const PREC = {
	'||': 1,
	'&&': 2,
	'==': 3,
	'!=': 3,
	'<': 4,
	'>': 4,
	'<=': 4,
	'>=': 4,
	'+': 5,
	'-': 5,
	'*': 6,
	'/': 6,
	'%': 6,
};
class Parser {
	constructor(src) {
		this.toks = lex(src);
		this.i = 0;
	}
	peek(text) {
		const t = this.toks[this.i];
		return text === undefined ? t : t.text === text && t.type !== 'str';
	}
	next() {
		return this.toks[this.i++];
	}
	accept(text) {
		if (!this.peek(text)) return false;
		this.i++;
		return true;
	}
	expect(text) {
		if (!this.accept(text))
			throw new SyntaxError(
				`line ${this.peek().line}: expected ${text}, got ${this.peek().text || 'end'}`,
			);
	}
	program() {
		const body = [];
		while (this.peek().type !== 'eof') body.push(this.statement());
		return { type: 'block', body };
	}
	block() {
		this.expect('{');
		const body = [];
		while (!this.accept('}')) body.push(this.statement());
		return { type: 'block', body };
	}
	statement() {
		if (this.peek('{')) return this.block();
		if (this.accept('let')) {
			const name = this.next().text;
			this.expect('=');
			const value = this.expr();
			this.expect(';');
			return { type: 'let', name, value };
		}
		if (this.accept('if')) {
			const test = this.expr();
			const then = this.block();
			const other = this.accept('else')
				? this.peek('if')
					? this.statement()
					: this.block()
				: null;
			return { type: 'if', test, then, other };
		}
		if (this.accept('while')) return { type: 'while', test: this.expr(), body: this.block() };
		if (this.accept('fn')) {
			const name = this.next().text;
			const params = [];
			this.expect('(');
			while (!this.accept(')')) {
				params.push(this.next().text);
				this.accept(',');
			}
			return { type: 'fn', name, params, body: this.block() };
		}
		const kind = this.accept('return') ? 'return' : this.accept('print') ? 'print' : 'expr';
		const value = this.expr();
		this.expect(';');
		return { type: kind, value };
	}
	expr(min = 0) {
		let left = this.unary();
		for (;;) {
			const op = this.peek().text;
			const p = this.peek().type === 'op' ? PREC[op] : undefined;
			if (!p || p <= min) break;
			this.next();
			left = { type: 'bin', op, left, right: this.expr(p) };
		}
		if (min === 0 && left.type === 'var' && this.accept('='))
			return { type: 'set', name: left.name, value: this.expr() };
		return left;
	}
	unary() {
		if (this.accept('-')) return { type: 'neg', value: this.unary() };
		if (this.accept('!')) return { type: 'not', value: this.unary() };
		const t = this.next();
		if (t.type === 'num') return { type: 'lit', value: Number(t.text) };
		if (t.type === 'str') return { type: 'lit', value: JSON.parse(t.text) };
		if (t.text === '(') {
			const e = this.expr();
			this.expect(')');
			return e;
		}
		if (t.type !== 'id') throw new SyntaxError(`line ${t.line}: unexpected ${t.text || 'end'}`);
		if (!this.accept('(')) return { type: 'var', name: t.text };
		const args = [];
		while (!this.accept(')')) {
			args.push(this.expr());
			this.accept(',');
		}
		return { type: 'call', name: t.text, args };
	}
}
exports.parse = (src) => new Parser(src).program();
