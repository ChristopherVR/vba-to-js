import type { Plugin, Host } from '../core/host';
export class Upper implements Plugin {
  readonly name = 'upper'; priority = 5; seen = new Set<string>();
  install(host: Host): void { host.on('text', t => { this.seen.add(t.toUpperCase()); }).on('num', this.num); }
  private num = (n: { value: number }): void => { this.seen.add('N' + n.value); };
}
