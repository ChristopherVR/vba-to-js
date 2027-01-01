// functions with own properties, memo, curry, middleware
interface Counter { (step?: number): number; count: number; reset(): void }
function makeCounter(name: string): Counter {
  const c = ((step = 1) => (c.count += step)) as Counter;
  c.count = 0;
  c.reset = () => { c.count = 0; console.log('reset ' + name); };
  return c;
}
function memo<A extends string | number, R>(fn: (a: A) => R): ((a: A) => R) & { hits: number } {
  const cache = new Map<A, R>();
  const m = (a: A): R => { if (cache.has(a)) { wrapped.hits++; return cache.get(a)!; } const r = fn(a); cache.set(a, r); return r; };
  const wrapped = Object.assign(m, { hits: 0 });
  return wrapped;
}
type Ctx = { path: string; out: string[]; user?: string };
type Mw = (ctx: Ctx, next: () => void) => void;
const compose = (...mws: Mw[]) => (ctx: Ctx): Ctx => { const go = (i: number): void => { const m = mws[i]; if (m) m(ctx, () => go(i + 1)); }; go(0); return ctx; };
const curry = (f: (a: number, b: number, c: number) => number) => (a: number) => (b: number) => (c: number) => f(a, b, c);
export function main(): void {
  const c = makeCounter('x'), d = makeCounter('y');
  c(); c(5); d(2);
  console.log(c.count, d.count, c(), typeof c); c.reset(); console.log(c.count, d.count);
  const sq = memo((n: number) => n * n);
  console.log(sq(4), sq(4), sq(5), sq(4), sq.hits);
  const app = compose((x, next) => { x.out.push('a'); next(); x.out.push('z'); }, (x, next) => { if (x.path === '/') { x.user = 'root'; next(); } else x.out.push('denied'); }, x => { x.out.push('hi ' + x.user); });
  console.log(app({ path: '/', out: [] }).out.join(), app({ path: '/q', out: [] }).out.join());
  console.log(curry((a, b, c) => a * b - c)(3)(4)(5));
}
