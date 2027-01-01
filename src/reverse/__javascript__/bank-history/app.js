// Bank with inheritance through util.inherits-like helper and errors.
function inherits(C, P) {
	C.prototype = Object.create(P.prototype, { constructor: { value: C } });
}
function Account(owner, balance) {
	this.owner = owner;
	this.balance = balance;
	this.history = [];
}
Account.prototype.deposit = function (n) {
	if (n <= 0) throw new Error('bad amount');
	this.balance += n;
	this.history.push({ type: 'in', n: n });
	return this.balance;
};
Account.prototype.withdraw = function (n) {
	if (n > this.balance) {
		var e = new Error('insufficient');
		e.code = 'E_FUNDS';
		throw e;
	}
	this.balance -= n;
	this.history.push({ type: 'out', n: n });
	return this.balance;
};
Account.prototype.toString = function () {
	return this.owner + ': ' + this.balance.toFixed(2);
};
Object.defineProperty(Account.prototype, 'size', {
	get: function () {
		return this.history.length;
	},
});
const util = require('util');
function Savings(owner, balance) {
	Account.call(this, owner, balance);
	this.rate = 0.1;
}
util.inherits(Savings, Account);
Savings.prototype.grow = function () {
	return this.deposit(this.balance * this.rate);
};
exports.main = function () {
	var a = new Account('Ann', 100);
	a.deposit(50);
	try {
		a.withdraw(500);
	} catch (e) {
		console.log(e.message, e.code);
	}
	try {
		a.deposit(-1);
	} catch (e) {
		console.log(e.message, e.code);
	} finally {
		console.log('done');
	}
	a.withdraw(30.5);
	console.log(String(a), a.size, '' + a);
	for (var i = 0, n = a.history.length; i < n; i++) {
		var h = a.history[i];
		console.log(h.type, h.n);
	}
	var s = new Savings('Bo', 200);
	console.log(s.grow(), s instanceof Account, String(s));
};
