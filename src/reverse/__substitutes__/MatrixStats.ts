// matrix + stats + csv
type Row = Record<string, string | number>;
class Matrix {
  private constructor(readonly rows: number, readonly cols: number, private readonly d: number[]) {}
  static of(...r: number[][]): Matrix { return new Matrix(r.length, r[0]!.length, r.flat()); }
  static identity(n: number): Matrix { return new Matrix(n, n, Array.from({ length: n * n }, (_, i) => (i % (n + 1) === 0 ? 1 : 0))); }
  at(r: number, c: number): number { return this.d[r * this.cols + c]!; }
  mul(o: Matrix): Matrix {
    if (this.cols !== o.rows) throw new TypeError(`shape ${this.rows}x${this.cols} vs ${o.rows}x${o.cols}`);
    const out = new Array<number>(this.rows * o.cols).fill(0);
    for (let i = 0; i < this.rows; i++) for (let j = 0; j < o.cols; j++) for (let k = 0; k < this.cols; k++) out[i * o.cols + j]! += this.at(i, k) * o.at(k, j);
    return new Matrix(this.rows, o.cols, out);
  }
  pow(n: number): Matrix { let r = Matrix.identity(this.rows), b: Matrix = this; while (n > 0) { if (n & 1) r = r.mul(b); b = b.mul(b); n >>= 1; } return r; }
  toString(): string { return Array.from({ length: this.rows }, (_, r) => this.d.slice(r * this.cols, (r + 1) * this.cols).join(' ')).join(' | '); }
}
function parseCsv(text: string): Row[] {
  const [head, ...body] = text.trim().split(/\r?\n/);
  const keys = head!.split(',').map(s => s.trim());
  return body.map(line => Object.fromEntries(line.split(',').map((v, i) => [keys[i]!, /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v])));
}
const stats = (xs: number[]) => { const n = xs.length, mean = xs.reduce((a, b) => a + b, 0) / n; const sorted = xs.slice().sort((a, b) => a - b); const mid = n >> 1; return { n, mean, median: n % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2, sd: Math.sqrt(xs.map(x => (x - mean) ** 2).reduce((a, b) => a + b) / (n - 1)) }; };
export function main(): void {
  const f = Matrix.of([1, 1], [1, 0]);
  console.log(String(f.pow(10)), f.pow(0).toString(), `${Matrix.of([1, 2, 3]).mul(Matrix.of([1], [2], [3]))}`);
  try { Matrix.of([1, 2]).mul(f).mul(Matrix.of([1, 2])); } catch (e) { console.log(e instanceof TypeError, (e as Error).name, (e as Error).message); }
  const rows = parseCsv('name, age,city\nAnn,30,Gent\nBob,41.5,Ath\nCy,-3,x1\n');
  for (const r of rows) console.log(Object.entries(r).map(([k, v]) => `${k}:${typeof v === 'number' ? v.toFixed(1) : v}`).join(';'));
  const ages = rows.map(r => r.age as number);
  const { mean, ...rest } = stats(ages);
  console.log(mean.toFixed(3), rest.n, rest.median, rest.sd.toFixed(4), Object.keys(rest).join());
  const pivot = rows.reduce<Record<string, number>>((acc, r) => { const k = String(r.city)[0]!; acc[k] = (acc[k] ?? 0) + Number(r.age); return acc; }, {});
  console.log(JSON.stringify(pivot), 'G' in pivot, delete pivot.G, 'G' in pivot, Object.keys(pivot).length);
}
