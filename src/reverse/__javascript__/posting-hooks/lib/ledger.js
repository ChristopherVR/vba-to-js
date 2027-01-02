'use strict';
const money = require('./money');
const { toCents } = money;
const MARK = Symbol('mark');

class Ledger {
	constructor() {
		this.entries = [];
		this.hooks = {};
		this[MARK] = 'ledger';
	}
	static isOne(x) {
		return x != null && x.hooks !== undefined;
	}
	static isMarked(x) {
		return !!(x && x[MARK]);
	}
	get mark() {
		return this[MARK];
	}
	on(name, hook) {
		(this.hooks[name] = this.hooks[name] || []).push(hook);
		return this;
	}
	post(account, amount, memo) {
		const entry = { account, cents: toCents(amount), memo: memo || null };
		this.entries.push(entry);
		(this.hooks.post || []).forEach((hook) => hook(entry, this));
		return entry;
	}
	balance(account) {
		return this.entries
			.filter((entry) => !account || entry.account === account)
			.reduce((sum, entry) => sum + entry.cents, 0);
	}
}

exports.Ledger = Ledger;
exports.open = () => new Ledger();
exports.version = '1.' + money.CENTS;
