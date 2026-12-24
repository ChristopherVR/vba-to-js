// A field that starts as an object made with arguments.
class Foo { constructor(public n: number) {} twice(): number { return this.n * 2; } }
class Bar { private f = new Foo(3); private g: Foo = new Foo(4); sum(): number { return this.f.twice() + this.g.n; } }
export function main(): void { console.log(new Bar().sum()); }
