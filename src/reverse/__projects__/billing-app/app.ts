import { Billing } from './services/billing';
import { Customer } from './models';
import * as utils from './utils';
export function main(): void {
  Customer.reset();
  const b = new Billing();
  const log: string[] = [];
  const off = b.onChange((i, from) => log.push(`${i.no}:${from}->${i.status}`));
  const a = new Customer('Acme', { street: 'Main 1', city: 'Gent' });
  const z = new Customer('Zed');
  const i1 = b.create(a, ['P1', 3, 19.99], ['P2', 1, 1250, 0.1]);
  const i2 = b.create(z, ['P3', 10, 0.35]);
  b.create(z);
  console.log(a.label, z.label, i1.net, i1.tax, i1.gross, i2.gross);
  b.send('INV-0001'); b.pay('INV-0001', new Date(2024, 0, 31));
  console.log(b.pay('INV-0002', new Date(2024, 1, 1)), b.pay('INV-9', new Date()));
  off(); b.send(i2.no);
  console.log(log.join(' '), i1.paidOn?.getMonth(), i2.paidOn?.getMonth() ?? 'unpaid');
  b.report().forEach(l => console.log(l));
  console.log(utils.money(-1234567.891), utils.money(5, 'USD'), i1.lines.length, i1.lines[1]!.discount, i2.lines[0]!.discount);
}
