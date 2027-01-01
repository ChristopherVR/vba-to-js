import type { Plugin } from '../core/host';
import { counter } from './counter';
import { Upper } from './upper';
export const all: Plugin[] = [counter(10), new Upper(), { name: 'end', install(h) { h.on('done', () => { h.trace.push('bye'); }); } }];
export { counter, Upper };
