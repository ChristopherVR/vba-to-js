// functions with own fields in many places
interface Tally { (n: number): void; total: number; label?: string | undefined; reset(): void; log: string[] }
function tally(label?: string): Tally {
  const f = function (n: number): void { f.total += n; f.log.push('+' + n); } as Tally;
  f.total = 0; f.log = []; f.label = label;
  f.reset = () => { f.total = 0; f.log.length = 0; };
  return f;
}
class Box { readonly t = tally('box'); all: Tally[] = []; byName = new Map<string, Tally>(); add(t: Tally): this { this.all.push(t); this.byName.set(t.label ?? '?', t); return this; } }
type Validator = ((v: string) => boolean) & { message: string; code?: number };
const required: Validator = Object.assign((v: string) => v.length > 0, { message: 'required' });
const longer = (n: number): Validator => Object.assign((v: string) => v.length > n, { message: `longer than ${n}`, code: n });
const check = (v: string, ...rules: Validator[]): string[] => rules.filter(r => !r(v)).map(r => r.message + ':' + r.code);
function debounceLike(fn: (x: number) => number) { let last = 0; const w = (x: number) => { last = fn(x); return last; }; w.last = () => last; w.calls = 0; return w; }
function id(x: number): number { id.seen++; return x; }
id.seen = 0;
const apply = (f: (x: number) => number, x: number) => f(x);
export function main(): void {
  const a = tally('a'), b = tally();
  a(3); a(4); b(1); console.log(a.total, b.total, a.label, b.label, a.log.join(), a.log.length);
  const bx = new Box().add(a).add(b); bx.t(9);
  bx.all.forEach(t => t(10)); bx.all[0]!.total *= 2; bx.byName.get('a')!.label = 'A';
  console.log(bx.t.total, a.total, b.total, a.label, bx.all[1]!.log.join('|'));
  a.reset(); console.log(a.total, a.log.length, b.total, bx.all.map(t => `${t.label}=${t.total}`).join());
  console.log(check('', required, longer(2)), check('abc', required, longer(2), longer(5)), required.message);
  const d = debounceLike(x => x * 2); d(4); d.calls++; d.calls += 2; console.log(d.last(), d.calls, d(5), d.last());
  console.log(apply(id, 3) + apply(id, 4), id(1), id.seen);
  console.log(a === bx.all[0], typeof a, a.label === 'A' ? 'yes' : 'no', { ...{ f: required.message } });
}
