// Values that may be texts, numbers or booleans, compared with literals of each kind.
type V = string | number | boolean | undefined;
type P = Record<string, V>;
const f = (p: P) =>
	Object.entries(p)
		.map(([k, v]) => (v === true ? k : v === false ? '!' + k : `${k}=${v}`))
		.join(' ');
const g = (p: P) =>
	Object.entries(p)
		.filter(([, v]) => v !== undefined && v !== false)
		.map((e) => (e[1] === true ? e[0] : e[0] + String(e[1])))
		.join(' ');
const h = (v: V) => (v === true ? 'T' : v !== false ? 'x' : 'F');
const i = (p: P) => {
	const out: string[] = [];
	for (const [k, v] of Object.entries(p)) out.push(v === true ? k : '-');
	for (const k in p) out.push(p[k] === true ? 'yes' : 'no');
	return out.join();
};
const j = (v: unknown) =>
	v === true ? 'T' : v === false ? 'F' : v === 1 ? 'one' : v === '1' ? 'text' : '?';
export function main(): void {
	const p: P = { a: true, b: 'x', c: false, d: 0, e: -1, f: 'True' };
	console.log(f(p));
	console.log(g(p));
	console.log(h('q'), h(true), h(false), h(0), h(-1), i(p));
	console.log(j(true), j('a'), j(0), j(false), j(1), j('1'), j(-1), j(null));
}
