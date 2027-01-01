import type { Plugin, Host } from '../core/host';
export function counter(start: number): Plugin & { total(): number } {
  let total = start;
  return { name: 'counter', priority: 1, install(host: Host) { host.on('num', ({ value, tag = 'none' }) => { total += value; host.trace.push(tag + '=' + total); return total < 20; }); }, total: () => total };
}
