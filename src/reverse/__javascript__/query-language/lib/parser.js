'use strict';
const { tokenize } = require('./tokens');
module.exports = class Parser {
	constructor(sql) {
		this.tokens = tokenize(sql);
		this.pos = 0;
	}
	peek() {
		return this.tokens[this.pos];
	}
	accept(type, value) {
		const t = this.peek();
		if (t && t.type === type && (value === undefined || t.value === value)) {
			this.pos++;
			return t;
		}
		return null;
	}
	expect(type, value) {
		const t = this.accept(type, value);
		if (!t) throw new SyntaxError(`Expected ${value || type} but got ${this.peek() || 'end'}`);
		return t;
	}
	parse() {
		this.expect('kw', 'select');
		const columns = [];
		do columns.push(this.accept('op', '*') ? '*' : this.expect('id').value);
		while (this.accept('op', ','));
		this.expect('kw', 'from');
		const query = {
			columns,
			table: this.expect('id').value,
			where: null,
			order: [],
			limit: Infinity,
		};
		if (this.accept('kw', 'where')) query.where = this.or();
		if (this.accept('kw', 'order')) {
			this.expect('kw', 'by');
			do {
				const name = this.expect('id').value;
				query.order.push({ name, desc: !!this.accept('kw', 'desc') });
			} while (this.accept('op', ','));
		}
		if (this.accept('kw', 'limit')) query.limit = this.expect('num').value;
		if (this.peek()) throw new SyntaxError('Unexpected ' + this.peek());
		return query;
	}
	or() {
		let left = this.and();
		while (this.accept('kw', 'or')) left = { op: 'or', left, right: this.and() };
		return left;
	}
	and() {
		let left = this.test();
		while (this.accept('kw', 'and')) left = { op: 'and', left, right: this.test() };
		return left;
	}
	test() {
		if (this.accept('op', '(')) {
			const e = this.or();
			this.expect('op', ')');
			return e;
		}
		const left = this.operand();
		const op = this.expect('op').value;
		return { op, left, right: this.operand() };
	}
	operand() {
		const t = this.accept('num') || this.accept('str');
		return t ? { value: t.value } : { name: this.expect('id').value };
	}
};
