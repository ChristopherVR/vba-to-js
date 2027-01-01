export interface Address { street: string; city: string; zip?: string }
export class Customer {
  private static nextId = 100;
  readonly id: number;
  constructor(public name: string, public address?: Address) { this.id = Customer.nextId++; }
  get label(): string { return `#${this.id} ${this.name}` + (this.address ? ` (${this.address.city})` : ''); }
  static reset(): void { Customer.nextId = 100; }
}
