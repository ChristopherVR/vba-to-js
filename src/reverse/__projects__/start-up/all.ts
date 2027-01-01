import './stars';
import { register } from './registry';
for (const c of ['a', 'b']) register(c, (n) => c.repeat(n));
export const version = 3;
