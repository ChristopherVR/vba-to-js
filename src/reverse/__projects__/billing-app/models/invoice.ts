import type { Customer } from './customer';
import { round2 } from '../utils';
export type Status = 'draft' | 'sent' | 'paid';
export interface Line { sku: string; qty: number; price: number; discount?: number | undefined }
export class Invoice {
  status: Status = 'draft';
  readonly lines: Line[] = [];
  paidOn: Date | null = null;
  constructor(public readonly no: string, public readonly customer: Customer) {}
  add(line: Line): this { this.lines.push({ ...line }); return this; }
  get net(): number { return round2(this.lines.reduce((s, l) => s + l.qty * l.price * (1 - (l.discount ?? 0)), 0)); }
  get tax(): number { return round2(this.net * 0.21); }
  get gross(): number { return round2(this.net + this.tax); }
  pay(on: Date): void { if (this.status !== 'sent') throw new Error(`Invoice ${this.no} is ${this.status}`); this.status = 'paid'; this.paidOn = on; }
}
