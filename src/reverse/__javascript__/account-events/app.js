const EventEmitter = require('events');
class Account extends EventEmitter {
	static #count = 0;
	#balance = 0;
	constructor(owner, { overdraft = 0 } = {}) {
		super();
		this.owner = owner;
		this.overdraft = overdraft;
		this.no = ++Account.#count;
	}
	get balance() {
		return this.#balance;
	}
	deposit(n) {
		if (!(n > 0)) throw new RangeError('Bad amount');
		this.#balance += n;
		this.emit('tx', { kind: 'in', n, at: this.no });
		return this;
	}
	withdraw(n) {
		if (this.#balance + this.overdraft < n) {
			this.emit('refused', n);
			return false;
		}
		this.#balance -= n;
		this.emit('tx', { kind: 'out', n, at: this.no });
		return true;
	}
}
class Savings extends Account {
	constructor(o, rate) {
		super(o);
		this.rate = rate;
	}
	addInterest() {
		return this.deposit(Math.round(this.balance * this.rate * 100) / 100);
	}
	get label() {
		return `${this.owner}#${this.no}`;
	}
}
const ledger = [];
const watch = (a) =>
	a
		.on('tx', ({ kind, n, at }) => ledger.push(`${at}${kind === 'in' ? '+' : '-'}${n}`))
		.on('refused', (n) => ledger.push('!' + n));
function transfer(from, to, n) {
	const ok = from.withdraw(n);
	if (ok) to.deposit(n);
	return ok;
}
exports.main = () => {
	const [a, b] = [new Account('ann', { overdraft: 50 }), new Savings('bob', 0.05)].map(watch);
	a.deposit(100);
	console.log(transfer(a, b, 120), transfer(a, b, 31), transfer(b, a, 20.5));
	b.addInterest();
	console.log(a.balance, b.balance, b.label, ledger);
	try {
		a.deposit(-1);
	} catch (e) {
		console.log(e instanceof RangeError, String(e));
	}
};
