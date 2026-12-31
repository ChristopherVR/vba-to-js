// Merged settings, deep equality, paths into objects and default patterns.
type Plain = { [k: string]: unknown };
const isPlain = (v: unknown): v is Plain =>
	typeof v === 'object' && v !== null && !Array.isArray(v);
function merge(a: Plain, b: Plain): Plain {
	const out: Plain = { ...a };
	for (const [k, v] of Object.entries(b)) {
		const old = out[k];
		out[k] = isPlain(old) && isPlain(v) ? merge(old, v) : v;
	}
	return out;
}
function equal(a: unknown, b: unknown): boolean {
	if (Object.is(a, b)) return true;
	if (Array.isArray(a) && Array.isArray(b))
		return a.length === b.length && a.every((x, i) => equal(x, b[i]));
	if (isPlain(a) && isPlain(b)) {
		const ka = Object.keys(a),
			kb = Object.keys(b);
		return ka.length === kb.length && ka.every((k) => k in b && equal(a[k], b[k]));
	}
	return false;
}
const get = (o: unknown, path: string, dflt?: unknown): unknown =>
	path
		.split('.')
		.reduce<unknown>(
			(v, k) => (isPlain(v) ? v[k] : Array.isArray(v) ? v[Number(k)] : undefined),
			o,
		) ?? dflt;
function set(o: Plain, path: string, value: unknown): void {
	const keys = path.split('.');
	const last = keys.pop()!;
	let cur = o;
	for (const k of keys) {
		if (!isPlain(cur[k])) cur[k] = {};
		cur = cur[k] as Plain;
	}
	cur[last] = value;
}
function flatten(o: Plain, pre = ''): [string, unknown][] {
	return Object.entries(o).flatMap(([k, v]) =>
		isPlain(v) ? flatten(v, `${pre}${k}.`) : [[pre + k, v] as [string, unknown]],
	);
}
interface Options {
	host: string;
	port: number;
	tls?: undefined | { cert: string; strict?: boolean };
	tags: string[];
}
function configure({
	host = 'localhost',
	port = 80,
	tls: { cert = 'none', strict = false } = { cert: 'self' },
	tags: [first = 'x', ...more] = [],
}: Partial<Options> = {}): string {
	return [host, port, cert, strict, first, more.length].join(':');
}
export function main(): void {
	const base = { a: 1, b: { c: [1, 2], d: { e: 'x' } }, z: null };
	const over = { b: { d: { f: true }, c: [9] }, n: 5 };
	const m = merge(base, over);
	console.log(m, equal(m, merge(base, over)), equal(m, base), equal([1, { a: 2 }], [1, { a: 2 }]));
	console.log(get(m, 'b.d.f'), get(m, 'b.c.0'), get(m, 'q.r', 'none'), get(m, 'z.y'));
	set(m, 'b.d.g', 7);
	set(m, 'k.l', [1]);
	console.log(
		flatten(m)
			.map(([k, v]) => `${k}=${JSON.stringify(v)}`)
			.join('&'),
	);
	console.log(
		configure(),
		configure({ port: 8080, tls: { cert: 'c', strict: true }, tags: ['p', 'q', 'r'] }),
		configure({ tls: undefined, tags: [] }),
	);
}
