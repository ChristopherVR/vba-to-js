import { Host } from './core/host';
import { all, counter, Upper } from './plugins';
export function main(): void {
  const h = new Host();
  const mine = counter(0);
  h.use(...all).use(mine);
  h.start();
  console.log(h.emit('text', 'abc'), h.emit('num', { value: 5, tag: 'a' }), h.emit('num', { value: 7 }), h.emit('num', { value: 1 }), h.emit('done', undefined));
  console.log(h.trace.join(','));
  const up = all.find((p): p is Upper => p instanceof Upper);
  console.log([...(up?.seen ?? [])].join('/'), mine.total());
}
