// Tokenizer and recursive descent calculator
function tokenize(src) {
	var out = [],
		i = 0;
	while (i < src.length) {
		var c = src[i];
		if (c === ' ') {
			i++;
			continue;
		}
		if (/[0-9.]/.test(c)) {
			var s = '';
			while (i < src.length && /[0-9.]/.test(src[i])) s += src[i++];
			out.push({ t: 'num', v: parseFloat(s) });
			continue;
		}
		if ('+-*/()^'.indexOf(c) >= 0) {
			out.push({ t: c });
			i++;
			continue;
		}
		if (/[a-z]/i.test(c)) {
			var id = '';
			while (i < src.length && /\w/.test(src[i])) id += src[i++];
			out.push({ t: 'id', v: id });
			continue;
		}
		throw new SyntaxError('Unexpected ' + c + ' at ' + i);
	}
	return out;
}
function Parser(tokens, env) {
	this.tokens = tokens;
	this.pos = 0;
	this.env = env || {};
}
Parser.prototype = {
	peek: function () {
		return this.tokens[this.pos] && this.tokens[this.pos].t;
	},
	next: function () {
		return this.tokens[this.pos++];
	},
	expr: function () {
		var v = this.term();
		while (this.peek() === '+' || this.peek() === '-')
			v = this.next().t === '+' ? v + this.term() : v - this.term();
		return v;
	},
	term: function () {
		var v = this.factor();
		while (this.peek() === '*' || this.peek() === '/') {
			if (this.next().t === '*') v *= this.factor();
			else v /= this.factor();
		}
		return v;
	},
	factor: function () {
		var b = this.unary();
		if (this.peek() === '^') {
			this.next();
			return Math.pow(b, this.factor());
		}
		return b;
	},
	unary: function () {
		var t = this.next();
		if (!t) throw new Error('Unexpected end');
		switch (t.t) {
			case 'num':
				return t.v;
			case '-':
				return -this.unary();
			case '(':
				var v = this.expr();
				if (this.peek() !== ')') throw new Error('Expected )');
				this.next();
				return v;
			case 'id':
				if (t.v in this.env) return this.env[t.v];
				throw new ReferenceError(t.v + ' is not defined');
			default:
				throw new Error('Unexpected ' + t.t);
		}
	},
};
function calc(src, env) {
	try {
		return new Parser(tokenize(src), env).expr();
	} catch (e) {
		return e.name + ': ' + e.message;
	}
}
exports.main = function () {
	[
		['1 + 2 * 3'],
		['(1 + 2) * -3'],
		['2 ^ 3 ^ 2'],
		['x / 4 + y', { x: 10, y: 1 }],
		['2 +'],
		['(1'],
		['a + 1'],
		['3 $ 4'],
	].forEach(function (c) {
		console.log(c[0], '=', calc(c[0], c[1]));
	});
};
