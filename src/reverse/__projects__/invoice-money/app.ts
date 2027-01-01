import { Money } from './money';
import { Invoice } from './invoice';
const attempt = <T>(f: () => T): string => {
	try {
		return String(f());
	} catch (e) {
		return e instanceof TypeError ? `type: ${e.message}` : (e as Error).message;
	}
};
export function main(): void {
	const usd = (n: number) => Money.of(n, 'USD');
	const inv = new Invoice(7, 'USD')
		.add(
			{ sku: 'pen', qty: 3, price: usd(1.15) },
			{ sku: 'ink', qty: 1, price: usd(9.99), discount: 0.1 },
		)
		.add({ sku: 'pen', qty: 2, price: usd(1.15) });
	console.log(inv.size, `${inv.net} + ${inv.tax} = ${inv.total}`);
	const width = Math.max(...[...inv.rows()].map(([l]) => l.length));
	for (const [l, r] of inv.rows()) console.log(l.padEnd(width, '.') + r.padStart(10, '.'));
	console.log(
		attempt(() => inv.pay('2024-01-02')),
		'|',
		inv.describe(),
	);
	inv.send('2024-01-01').pay('2024-01-02', 'cash');
	console.log(
		inv.describe(),
		'|',
		attempt(() => inv.add()),
		'|',
		JSON.stringify(inv.status),
	);
	console.log(
		attempt(() => usd(1).plus(Money.of(1, 'EUR'))),
		usd(10).split(3).join(' '),
		usd(-0.05).toString(),
		String(Money.zero('GBP')),
	);
	const byKind = [inv, new Invoice(8, 'EUR')].reduce<Record<string, number[]>>((acc, i) => {
		(acc[i.status.kind] ||= []).push(i.id);
		return acc;
	}, {});
	console.log(JSON.stringify(byKind), Object.keys(byKind).length);
}
