// Functions made by callbacks at the top of a file, copies from getters, registries and queues.
function part0() {
	const L = ['a', 'b'];
	const o = L.reduce((o, l, i) => ({ ...o, [l]: (m) => i + l + m }), {});
	console.log(o.b('x'), o.a('y'));
}
const L1 = ['a', 'b'];
const o1 = L1.map((l, i) => (m) => i + l + m);
function part1() {
	console.log(o1[0]('x'), o1[1]('y'));
}
const L2 = ['a', 'b'];
const o2 = {};
L2.forEach((l, i) => {
	o2[l] = (m) => i + l + m;
});
function part2() {
	console.log(o2.a('x'), o2.b('y'));
}
const o3 = Object.fromEntries(['a', 'b'].map((l, i) => [l, (m) => i + l + m]));
function part3() {
	console.log(o3.a('x'), o3.b('y'));
}
class B4 {
	#l = ['a'];
	get log() {
		return [...this.#l];
	}
}
function part4() {
	const b = new B4();
	b.log.push('x');
	console.log(b.log, b.log.push('y'), b.log.reverse().length);
}
class B5 {
	constructor() {
		this.l = [3, 1];
	}
	get log() {
		return this.l;
	}
}
function part5() {
	const b = new B5();
	b.log.push(2);
	b.log.sort();
	console.log(b.log, b.l);
}
const deep6 = (a, b) => {
	if (a === b) return true;
	if (typeof a !== 'object' || typeof b !== 'object' || a == null || b == null) return false;
	const k6 = Object.keys(a);
	return k6.length === Object.keys(b).length && k6.every((x) => deep6(a[x], b[x]));
};
function part6() {
	console.log(
		deep6({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] }),
		deep6([1, 2], [1, 3]),
		deep6(null, {}),
		deep6({ a: undefined }, { b: undefined }),
		deep6('1', 1),
	);
}
const LEVELS7 = ['debug', 'info', 'warn'];
const logger7 = LEVELS7.reduce(
	(o, l, i) => ({ ...o, [l]: (m) => `${i}:${l.toUpperCase()} ${m}` }),
	{},
);
function part7() {
	console.log(
		logger7.warn('x'),
		Object.keys(logger7).join(),
		logger7['in' + 'fo']('y'),
		typeof logger7.nope,
	);
}
const bank8 = (() => {
	let total8 = 0;
	const log8 = [];
	return {
		deposit(n) {
			total8 += n;
			log8.push(`+${n}`);
			return total8;
		},
		get total() {
			return total8;
		},
		get log() {
			return [...log8];
		},
	};
})();
function part8() {
	bank8.deposit(5);
	bank8.deposit(7);
	bank8.log.push('x');
	console.log(bank8.total, bank8.log);
}
const money9 = { USD: { sym: '$', rate: 1 }, EUR: { sym: 'E', rate: 0.5 } };
const conv9 = (n, from, to) => {
	const { rate: a } = money9[from],
		{ rate: b, sym } = money9[to];
	return sym + ((n / a) * b).toFixed(2);
};
function part9() {
	console.log(conv9(10, 'USD', 'EUR'), conv9(3, 'EUR', 'USD'));
	money9.GBP = { sym: 'L', rate: 0.4 };
	console.log(conv9(1, 'USD', 'GBP'), Object.keys(money9).length);
	try {
		conv9(1, 'X', 'USD');
	} catch (e) {
		console.log(e instanceof TypeError);
	}
}
const q10 = [];
let busy10 = false;
function enqueue10(job) {
	q10.push(job);
	if (!busy10) drain10();
}
function drain10() {
	busy10 = true;
	let j10;
	while ((j10 = q10.shift())) j10();
	busy10 = false;
}
function part10() {
	const o = [];
	enqueue10(() => {
		o.push(1);
		enqueue10(() => o.push(3));
		o.push(2);
	});
	enqueue10(() => o.push(4));
	console.log(o, q10.length, busy10);
}
exports.main = function () {
	part0();
	part1();
	part2();
	part3();
	part4();
	part5();
	part6();
	part7();
	part8();
	part9();
	part10();
};
