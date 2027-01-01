// A text diff, a wrapped table and a template engine.
function lcs<T>(a: readonly T[], b: readonly T[]) {
	const t: number[][] = Array.from({ length: a.length + 1 }, () =>
		new Array<number>(b.length + 1).fill(0),
	);
	for (let i = a.length - 1; i >= 0; i--)
		for (let j = b.length - 1; j >= 0; j--)
			t[i]![j] = a[i] === b[j] ? t[i + 1]![j + 1]! + 1 : Math.max(t[i + 1]![j]!, t[i]![j + 1]!);
	const out: string[] = [];
	let [i, j] = [0, 0];
	while (i < a.length && j < b.length) {
		if (a[i] === b[j]) {
			out.push(` ${a[i++]}`);
			j++;
		} else if (t[i + 1]![j]! >= t[i]![j + 1]!) out.push(`-${a[i++]}`);
		else out.push(`+${b[j++]}`);
	}
	return [...out, ...a.slice(i).map((x) => `-${x}`), ...b.slice(j).map((x) => `+${x}`)];
}
const wrap = (s: string, w: number) =>
	s.split(/\s+/).reduce<string[]>((ls, x) => {
		const l = ls[ls.length - 1];
		if (l !== undefined && l.length + 1 + x.length <= w) ls[ls.length - 1] = `${l} ${x}`;
		else ls.push(x);
		return ls;
	}, []);
const table = (rows: readonly (readonly (string | number)[])[]) => {
	const w = rows[0]!.map((_, c) => Math.max(...rows.map((r) => String(r[c]).length)));
	return rows.map((r) =>
		r
			.map((v, c) => (typeof v === 'number' ? String(v).padStart(w[c]!) : v.padEnd(w[c]!)))
			.join(' | ')
			.trimEnd(),
	);
};
type Ctx = { [k: string]: unknown };
const FILTERS: Record<string, (s: string, arg?: string) => string> = {
	upper: (s) => s.toUpperCase(),
	cut: (s, n = '3') => s.slice(0, +n),
	or: (s, d = '-') => s || d,
};
const look = (c: Ctx, p: string): unknown =>
	p.split('.').reduce<unknown>((o, k) => (o as Ctx | undefined)?.[k], c);
function render(t: string, c: Ctx): string {
	return t
		.replace(/\{#(\w+)\}([\s\S]*?)\{\/\1\}/g, (_, k: string, body: string) =>
			((look(c, k) as Ctx[] | undefined) ?? [])
				.map((x, i) => render(body, { ...c, ...x, i }))
				.join(''),
		)
		.replace(/\{([\w.]+)((?:\|\w+(?::\w+)?)*)\}/g, (_, p: string, fs: string) =>
			fs
				.split('|')
				.filter(Boolean)
				.reduce(
					(s, f) => {
						const [n, a] = f.split(':');
						return FILTERS[n!]!(s, a);
					},
					String(look(c, p) ?? ''),
				),
		);
}
export function main(): void {
	console.log(lcs([...'kitten'], [...'sitting']).join(' '));
	console.log(
		wrap('the quick brown fox jumps over the lazy dog', 11),
		table([
			['name', 'n'],
			['ann', 5],
			['bo', 12.5],
		]).join('\n'),
	);
	console.log(
		render('Hi {user.name|upper}{user.nick|or:none}! {#items}{i}:{t|cut:2} {/items}{gone.x}.', {
			user: { name: 'Ann' },
			items: [{ t: 'apple' }, { t: 'fig' }],
		}),
	);
}
