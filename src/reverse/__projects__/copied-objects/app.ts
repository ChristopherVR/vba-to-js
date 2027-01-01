// Copies of objects that have methods, and lists of what such objects hold.
import { account, light, type Theme } from './themes';

const rate = 2;
const base = {
	fee: 1,
	total(n: number) {
		return n * rate + this.fee;
	},
};
const free = { ...base, fee: 0 };
const half = {
	...free,
	total(n: number) {
		return n / rate - this.fee;
	},
};
const dark: Theme = { ...light, name: 'dark', dark: true };
const themes: Theme[] = [light, dark, { ...dark, name: 'black' }];

const commands = {
	add(a: number, b: number) {
		return a + b;
	},
	negate: (a: number, _b: number) => -a,
};
const more = { ...commands, subtract: (a: number, b: number) => a - b };

function counter(start: number) {
	const up = {
		value: start,
		up() {
			return ++this.value;
		},
	};
	return {
		...up,
		down() {
			return --this.value;
		},
	};
}

export function main(): void {
	console.log(base.total(5), free.total(5), half.total(5));
	console.log(themes.map((t) => t.css()).join(' '));
	const first = { ...account };
	const second = Object.assign({}, account, { balance: 100 });
	first.put(5);
	second.put(1).put(2);
	console.log(first.balance, first.label, second.balance, second.label, account.balance);
	for (const [name, run] of Object.entries(more)) console.log(name, run(6, 3));
	const c = counter(5);
	console.log(c.up(), c.up(), c.down(), c.value);
	const listed = Object.entries(base);
	console.log(listed.length, listed.filter(([, v]) => typeof v !== 'function').length);
	base.fee = 3;
	base.total(1);
	console.log({ ...base, fee: 9 }.total(1), Object.keys(base).join());
}
