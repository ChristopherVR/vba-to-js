import { Bus } from './events';
export interface Events extends Record<string, unknown> { text: string; num: { value: number; tag?: string }; done: undefined }
export interface Plugin { readonly name: string; priority?: number; install(host: Host): void }
export class Host extends Bus<Events> {
  readonly trace: string[] = [];
  private plugins: Plugin[] = [];
  use(...p: Plugin[]): this { this.plugins.push(...p); return this; }
  start(): void { [...this.plugins].sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0)).forEach(p => { this.trace.push('+' + p.name); p.install(this); }); }
  protected override after(name: string, count: number): void { this.trace.push(`${name}x${count}`); }
}
