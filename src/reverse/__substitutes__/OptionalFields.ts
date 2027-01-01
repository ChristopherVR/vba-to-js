// undefined shown
interface L { a: number; d?: number; s?: string; u: number | undefined; b?: boolean }
class K { q?: number; t: string | undefined; constructor(public z?: number) {} }
export function main(): void {
  const l: L = { a: 1, u: undefined }; const k = new K(); const arr: L[] = [{ a: 2, u: 1 }, { a: 3, d: 4, s: "x", u: undefined, b: false }];
  console.log(l.d, l.s, arr[0]!.d, arr[1]!.d, arr[1]!.s);
  console.log(k.q, k.t, k.z, `${l.d} ${k.z} ${arr[0]!.s}`, 'p' + l.d, l.s + 'q');
  console.log(String(l.d), [l.d, 1].join('-'), l.d === undefined);
  const { d, s = 'def' } = l; console.log(d, s);
  for (const { a, d } of arr) console.log(a, d);

  console.log(l.u, arr[0]!.u, l.b, arr[1]!.b, `${arr[1]!.u}`);
  const total = arr.reduce((t, x) => t + (x.d ?? 0), 0); console.log(total, (l.d ?? 1) * 2, (arr[1]!.d as number) + 1, arr[1]!.d! * 2);
  if (arr[1]!.d) console.log(arr[1]!.d + 1, arr[1]!.s!.length, arr[1]!.s?.toUpperCase());
  let n = 0; for (const x of arr) { if (x.d !== undefined) n += x.d; } console.log(n);
  const y: number | undefined = arr[1]!.d; if (y !== undefined && y > 3) console.log('y', y * 2, y.toFixed(1));
  l.d = 7; console.log(l.d, l.d * 2); l.s = 'set'; console.log(l.s, l.s.length); delete l.d; console.log(l.d);
  if (l.s) { const q = l.s; console.log(q, q + 1, q.length); }
}
