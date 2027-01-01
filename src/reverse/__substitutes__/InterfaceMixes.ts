// intersections of interfaces with methods
interface Shape { readonly kind: string; area(): number; note?: string }
interface Named { name: string }
interface Mover { move(dx: number): void; x: number }
type Sprite = Shape & Mover & Named;
function square(n: number): Shape & { side: number; grow(by: number): void } {
  return { kind: 'sq', side: n, area() { return this.side ** 2; }, grow(by) { this.side += by; } };
}
function sprite(name: string): Sprite { let x = 0; return { name, kind: 'sprite', x: 1, area: () => 0, move(dx) { x += dx; this.x = x; } }; }
class Dot implements Shape, Named { kind = 'dot'; constructor(public name: string) {} area(): number { return 1; } }
const label = (s: Shape & Named): string => `${s.name}/${s.kind}/${s.area()}/${s.note ?? '-'}`;
export function main(): void {
  const q = square(3); q.grow(1); console.log(q.side, q.area(), q.kind, q.note);
  const s = sprite('hero'); s.move(4); s.move(2); console.log(s.x, s.name, s.area());
  const all: Shape[] = [q, s, new Dot('d')]; all[1]!.note = 'n';
  console.log(all.map(a => a.kind + a.area() + (a.note ?? '')).join());
  console.log(label(s), label(new Dot('p')), all.reduce((t, a) => t + a.area(), 0));
}
