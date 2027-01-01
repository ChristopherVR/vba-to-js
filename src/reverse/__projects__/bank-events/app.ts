import { Account, Bank, Checking, Savings } from './bank';
export function main(): void {
	const bank = new Bank();
	const log: string[] = [];
	const s = bank.open(new Savings(100)),
		c = bank.open(new Checking(20));
	bank.on('moved', ({ from, to, amount }) => log.push(`${from}->${to} ${amount}`));
	const off = bank.on('refused', (why) => log.push(why));
	bank.once('moved', (m) => log.push('first ' + m.amount));
	console.log(
		bank.move(s.id, c.id, 30),
		bank.move(c.id, s.id, 90),
		bank.move(c.id, s.id, 100),
		bank.move('?', s.id, 1),
	);
	off();
	bank.move(s.id, '!', 1);
	s.accrue();
	console.log(log.join(' | '), bank.count);
	console.log(
		[...bank].map(String).join(),
		[...bank].map((a: Account) => a.available),
		s instanceof Account,
		c instanceof Savings,
	);
}
