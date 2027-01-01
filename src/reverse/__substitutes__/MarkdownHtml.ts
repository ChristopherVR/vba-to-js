// Markdown to HTML, with a table of rules whose replacements are texts or functions.
type Block =
	| { kind: 'h'; level: number; text: string }
	| { kind: 'p'; text: string }
	| { kind: 'ul' | 'ol'; items: string[] }
	| { kind: 'code'; lang: string; lines: string[] }
	| { kind: 'table'; head: string[]; rows: string[][] };
const escapeHtml = (s: string) =>
	s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c);
const RULES: [RegExp, string | ((...m: string[]) => string)][] = [
	[/\*\*(.+?)\*\*/g, '<b>$1</b>'],
	[/(^|\W)_([^_]+)_(?=\W|$)/g, '$1<i>$2</i>'],
	[/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, text, href) => `<a href="${href}">${text}</a>`],
	[/`([^`]+)`/g, (_, code) => `<code>${code}</code>`],
];
const inline = (s: string): string =>
	RULES.reduce(
		(t, [re, to]) => (typeof to === 'string' ? t.replace(re, to) : t.replace(re, to)),
		escapeHtml(s),
	);
const cells = (l: string) =>
	l
		.replace(/^\||\|$/g, '')
		.split('|')
		.map((c) => c.trim());
function parse(src: string): Block[] {
	const out: Block[] = [];
	const lines = src.split(/\r?\n/);
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i]!;
		if (!line.trim()) continue;
		let m: RegExpMatchArray | null;
		if ((m = line.match(/^(#{1,6})\s+(.*?)\s*#*$/))) {
			out.push({ kind: 'h', level: m[1]!.length, text: m[2]! });
			continue;
		}
		if ((m = /^```(\w*)$/.exec(line))) {
			const block: string[] = [];
			while (++i < lines.length && lines[i] !== '```') block.push(lines[i]!);
			out.push({ kind: 'code', lang: m[1] || 'text', lines: block });
			continue;
		}
		if ((m = line.match(/^(?:([-*])|(\d+)\.)\s+(.*)$/))) {
			const kind = m[1] ? 'ul' : 'ol';
			const last = out[out.length - 1];
			if (last && last.kind === kind && lines[i - 1]?.trim()) last.items.push(m[3]!);
			else out.push({ kind, items: [m[3]!] });
			continue;
		}
		if (line.startsWith('|') && /^\|[\s:|-]+\|$/.test(lines[i + 1] ?? '')) {
			const head = cells(line);
			const rows: string[][] = [];
			i++;
			while (lines[i + 1]?.startsWith('|')) rows.push(cells(lines[++i]!));
			out.push({ kind: 'table', head, rows });
			continue;
		}
		const text = [line];
		while (lines[i + 1]?.trim() && !/^(#|```|[-*]\s|\d+\.\s|\|)/.test(lines[i + 1]!))
			text.push(lines[++i]!);
		out.push({ kind: 'p', text: text.join(' ') });
	}
	return out;
}
function html(b: Block): string {
	switch (b.kind) {
		case 'h':
			return `<h${b.level} id="${b.text.toLowerCase().replace(/[^a-z0-9]+/g, '-')}">${inline(b.text)}</h${b.level}>`;
		case 'p':
			return `<p>${inline(b.text)}</p>`;
		case 'ul':
		case 'ol':
			return `<${b.kind}>${b.items.map((x) => `<li>${inline(x)}</li>`).join('')}</${b.kind}>`;
		case 'code':
			return `<pre class="${b.lang}">${b.lines.map(escapeHtml).join('\n')}</pre>`;
		case 'table':
			return `<table><tr>${b.head.map((h) => `<th>${inline(h)}</th>`).join('')}</tr>${b.rows.map((r) => '<tr>' + r.map((c) => `<td>${inline(c)}</td>`).join('') + '</tr>').join('')}</table>`;
	}
}
export function main(): void {
	const doc = [
		'# Hello, World! #',
		'',
		'Some **bold** and _it_ text',
		'on `two < 1` lines.',
		'',
		'- one',
		'- [two](http://x.y/z)',
		'',
		'1. a',
		'2. b',
		'```ts',
		'if (a < b) {',
		'}',
		'```',
		'| A | B |',
		'|---|:-:|',
		'| 1 | **2** |',
		'| x & y | "q" |',
		'## End',
	].join('\n');
	const blocks = parse(doc);
	for (const b of blocks) console.log(html(b));
	console.log(blocks.map((b) => b.kind).join(), blocks.length);
	const counts = blocks.reduce<Record<string, number>>(
		(c, { kind }) => ({ ...c, [kind]: (c[kind] ?? 0) + 1 }),
		{},
	);
	console.log(counts);
}
