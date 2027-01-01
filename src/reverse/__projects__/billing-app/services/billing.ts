import { Invoice, Customer, type Status } from '../models';
import { groupBy, money } from '../utils';
type Listener = (inv: Invoice, from: Status) => void;
export class Billing {
  private invoices = new Map<string, Invoice>();
  private listeners: Listener[] = [];
  onChange(fn: Listener): () => void { this.listeners.push(fn); return () => { this.listeners = this.listeners.filter(l => l !== fn); }; }
  create(customer: Customer, ...lines: [string, number, number, number?][]): Invoice {
    const no = `INV-${String(this.invoices.size + 1).padStart(4, '0')}`;
    const inv = new Invoice(no, customer);
    for (const [sku, qty, price, discount] of lines) inv.add({ sku, qty, price, discount });
    this.invoices.set(no, inv);
    return inv;
  }
  send(no: string): void { const inv = this.find(no); const from = inv.status; inv.status = 'sent'; this.listeners.forEach(l => l(inv, from)); }
  pay(no: string, on: Date): boolean {
    try { const inv = this.find(no); const from = inv.status; inv.pay(on); this.listeners.forEach(l => l(inv, from)); return true; }
    catch (e) { console.log('failed:', (e as Error).message); return false; }
  }
  private find(no: string): Invoice { const inv = this.invoices.get(no); if (!inv) throw new RangeError('No invoice ' + no); return inv; }
  report(): string[] {
    const by = groupBy([...this.invoices.values()], i => i.status);
    return [...by].sort(([a], [b]) => a.localeCompare(b)).map(([s, list]) => `${s.padEnd(6)}|${String(list.length).padStart(3)}|${money(list.reduce((t, i) => t + i.gross, 0)).padStart(14)}`);
  }
}
