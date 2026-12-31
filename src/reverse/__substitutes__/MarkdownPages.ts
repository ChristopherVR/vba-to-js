// Markdown as HTML, with nested headings: a text or null that a closure changes.
const esc = (s: string): string =>
	s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const inline = (s: string): string =>
	esc(s)
		.replace(/`([^`]+)`/g, '<code>$1</code>')
		.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
		.replace(/\*(.+?)\*/g, '<i>$1</i>')
		.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');
interface Heading {
	level: number;
	text: string;
	id: string;
	children: Heading[];
}
function convert(md: string): { html: string; toc: Heading[] } {
	const out: string[] = [];
	const flat: Heading[] = [];
	let list: 'ul' | 'ol' | null = null;
	let para: string[] = [];
	const flush = (): void => {
		if (para.length) {
			out.push(`<p>${inline(para.join(' '))}</p>`);
			para = [];
		}
	};
	const close = (): void => {
		if (list) {
			out.push(`</${list}>`);
			list = null;
		}
	};
	for (const line of md.split(/\r?\n/)) {
		let m: RegExpMatchArray | null;
		if ((m = line.match(/^(#{1,3})\s+(.*)$/))) {
			flush();
			close();
			const text = m[2]!;
			const id = text.toLowerCase().replace(/\W+/g, '-');
			flat.push({ level: m[1]!.length, text, id, children: [] });
			out.push(`<h${m[1]!.length} id="${id}">${inline(text)}</h${m[1]!.length}>`);
		} else if ((m = line.match(/^(?:([-*])|(\d+)\.)\s+(.*)$/))) {
			flush();
			const kind = m[1] ? 'ul' : 'ol';
			if (list !== kind) {
				close();
				out.push(`<${kind}>`);
				list = kind;
			}
			out.push(`<li>${inline(m[3]!)}</li>`);
		} else if (line.trim() === '') {
			flush();
			close();
		} else para.push(line.trim());
	}
	flush();
	close();
	const root: Heading = { level: 0, text: '', id: '', children: [] };
	const stack = [root];
	for (const h of flat) {
		while (stack[stack.length - 1]!.level >= h.level) stack.pop();
		stack[stack.length - 1]!.children.push(h);
		stack.push(h);
	}
	return { html: out.join('\n'), toc: root.children };
}
const outline = (hs: Heading[], n = 0): string =>
	hs.map((h) => '  '.repeat(n) + '- ' + h.text + '\n' + outline(h.children, n + 1)).join('');
export function main(): void {
	const { html, toc } = convert(
		'# Title & more\nSome *text* with `code<>`\nand **bold**.\n\n## List\n- one\n- two [x](http://y)\n1. first\n\n### Deep\n## Other\nend',
	);
	console.log(html);
	console.log(outline(toc));
	const words =
		html
			.replace(/<[^>]+>/g, ' ')
			.toLowerCase()
			.match(/[a-z]+/g) ?? [];
	const freq = words.reduce((m, w) => m.set(w, (m.get(w) ?? 0) + 1), new Map<string, number>());
	console.log(
		[...freq]
			.filter(([, n]) => n > 1)
			.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
			.map(([w, n]) => `${w}:${n}`)
			.join(' '),
		words.length,
	);
}
