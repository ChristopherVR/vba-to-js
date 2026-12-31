// Lines of one width, differences of lists, query strings and templates.
export const slug = (s: string): string =>
	s
		? s
				.toLowerCase()
				.replace(/[^a-z0-9]+/g, '-')
				.replace(/^-+|-+$/g, '')
		: s;
function wrap(text: string, width: number): string[] {
	const out: string[] = [];
	let line = '';
	for (const word of text.split(/\s+/)) {
		if (line && line.length + 1 + word.length > width) {
			out.push(line);
			line = word;
		} else line = line ? `${line} ${word}` : word;
	}
	if (line) out.push(line);
	return out;
}
function justify(line: string, width: number): string {
	const words = line.split(' ');
	if (words.length === 1) return line;
	let gaps = width - words.join('').length;
	let out = '';
	words.forEach((w, i) => {
		out += w;
		const left = words.length - 1 - i;
		if (left > 0) {
			const n = Math.ceil(gaps / left);
			out += ' '.repeat(n);
			gaps -= n;
		}
	});
	return out;
}
type Op = ['=' | '-' | '+', string];
function diff(a: string[], b: string[]): Op[] {
	const t = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
	for (let i = a.length - 1; i >= 0; i--)
		for (let j = b.length - 1; j >= 0; j--)
			t[i]![j] = a[i] === b[j] ? t[i + 1]![j + 1]! + 1 : Math.max(t[i + 1]![j]!, t[i]![j + 1]!);
	const out: Op[] = [];
	let i = 0,
		j = 0;
	while (i < a.length || j < b.length) {
		if (i < a.length && j < b.length && a[i] === b[j]) {
			out.push(['=', a[i]!]);
			i++;
			j++;
		} else if (j >= b.length || (i < a.length && t[i + 1]![j]! >= t[i]![j + 1]!))
			out.push(['-', a[i++]!]);
		else out.push(['+', b[j++]!]);
	}
	return out;
}
function query(q: string): Record<string, string | string[]> {
	const out: Record<string, string | string[]> = {};
	for (const part of q.replace(/^\?/, '').split('&').filter(Boolean)) {
		const [k, v = ''] = part.split('=').map((s) => decodeURIComponent(s.replace(/\+/g, ' '))) as [
			string,
			string?,
		];
		const old = out[k];
		if (old === undefined) out[k] = v;
		else if (Array.isArray(old)) old.push(v);
		else out[k] = [old, v];
	}
	return out;
}
const fill = (t: string, v: Record<string, unknown>): string =>
	t.replace(/\{\{\s*(\w+)(?:\|(\w+))?\s*\}\}/g, (_, k: string, f?: string) => {
		const x = String(v[k] ?? '');
		return f === 'upper' ? x.toUpperCase() : f === 'len' ? String(x.length) : x;
	});
export function main(): void {
	const lines = wrap('The quick brown fox jumps over the lazy dog and runs away', 16);
	for (const l of lines) console.log(`|${justify(l, 16)}|`);
	console.log(
		slug('  Hello, World! (2nd try) '),
		diff(['a', 'b', 'c'], ['a', 'c', 'd'])
			.map((o) => o.join(''))
			.join(' '),
	);
	const q = query('?a=1&b=x+y&a=2&c&a=%C3%A9');
	console.log(q, Object.keys(q).length);
	console.log(fill('Hi {{ name|upper }}, {{n}} {{name|len}}{{none}}!', { name: 'Ann', n: 3 }));
}
