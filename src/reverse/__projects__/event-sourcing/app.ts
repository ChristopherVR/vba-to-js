import { EventStore } from './infra/store';
import { Money, CurrencyError } from './domain/money';
export function main(): void {
	const st = new EventStore();
	st.append(
		'a',
		{ type: 'opened', id: 'a', currency: 'EUR' },
		{ type: 'deposited', amount: Money.of(100.1), memo: 'pay' },
	);
	console.log(st.append('a', { type: 'withdrawn', amount: Money.of(30.05) }));
	st.append(
		'b',
		{ type: 'opened', id: 'b', currency: 'USD' },
		{ type: 'deposited', amount: Money.of(5, 'USD') },
		{ type: 'closed' },
	);
	const a = st.load('a'),
		b = st.load('b');
	console.log(`${a.balance}`, a.open, a.history.join(' '), String(b.balance), b.open, st.size);
	console.log(
		st.load('a', 2).balance.toString(),
		st.load('zz').id === '',
		JSON.stringify(a.balance),
		JSON.stringify({ b: b.balance, n: b.history }),
	);
	try {
		a.balance.plus(b.balance);
	} catch (e) {
		if (e instanceof CurrencyError) console.log(e.name, e.message, e.left, e.right);
		else throw e;
	}
	console.log(
		Money.of(10).split(3).join(' + '),
		Money.of(1).equals(Money.of(1.001)),
		[...st.stream((e) => e.type === 'deposited')]
			.map(([id, e]) => id + ':' + (e.type === 'deposited' ? e.amount : ''))
			.join(),
	);
}
