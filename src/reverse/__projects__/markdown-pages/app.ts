// A markdown to HTML converter with a small tokenizer and nested lists.
type Block =
	| { kind: 'heading'; level: number; text: string }
	| { kind: 'list'; ordered: boolean; items: ListItem[] }
	| { kind: 'code'; lang: string | null; lines: string[] }
	| { kind: 'para'; text: string };
interface ListItem {
	text: string;
	children: ListItem[];
}
const escape = (s: string) =>
	s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const inline = (s: string): string =>
	escape(s)
		.replace(/`([^`]+)`/g, '<code>$1</code>')
		.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
		.replace(/\*(.+?)\*/g, '<i>$1</i>')
		.replace(
			/\[([^\]]*)\]\(([^)\s]+)\)/g,
			(_, text: string, url: string) => `<a href="${url}">${text || url}</a>`,
		);
function parse(src: string): Block[] {
	const lines = src.split(/\r?\n/);
	const out: Block[] = [];
	let i = 0;
	const peek = () => lines[i];
	while (i < lines.length) {
		const line = lines[i]!;
		let m: RegExpExecArray | null;
		if (!line.trim()) {
			i++;
			continue;
		}
		if ((m = /^(#{1,6})\s+(.*)$/.exec(line))) {
			out.push({ kind: 'heading', level: m[1]!.length, text: m[2]! });
			i++;
		} else if ((m = /^```(\w*)$/.exec(line))) {
			const block: Block = { kind: 'code', lang: m[1] || null, lines: [] };
			for (i++; i < lines.length && peek() !== '```'; i++) block.lines.push(peek()!);
			i++;
			out.push(block);
		} else if (/^\s*(?:[-*]|\d+\.)\s/.test(line)) {
			const root: ListItem[] = [];
			const stack: { indent: number; items: ListItem[] }[] = [{ indent: -1, items: root }];
			const ordered = /^\s*\d/.test(line);
			while ((m = /^(\s*)(?:[-*]|\d+\.)\s+(.*)$/.exec(peek() ?? ''))) {
				const indent = m[1]!.length;
				while (stack.length > 1 && stack.at(-1)!.indent >= indent) stack.pop();
				const item: ListItem = { text: m[2]!, children: [] };
				stack.at(-1)!.items.push(item);
				stack.push({ indent, items: item.children });
				i++;
			}
			out.push({ kind: 'list', ordered, items: root });
		} else {
			const text: string[] = [];
			while (peek()?.trim() && !/^(#|```)/.test(peek()!)) text.push(lines[i++]!.trim());
			out.push({ kind: 'para', text: text.join(' ') });
		}
	}
	return out;
}
const list = (items: readonly ListItem[], tag: string): string =>
	items.length
		? `<${tag}>${items.map(({ text, children }) => `<li>${inline(text)}${list(children, tag)}</li>`).join('')}</${tag}>`
		: '';
const render: { [K in Block['kind']]: (b: Extract<Block, { kind: K }>) => string } = {
	heading: ({ level, text }) => `<h${level}>${inline(text)}</h${level}>`,
	list: (b) => list(b.items, b.ordered ? 'ol' : 'ul'),
	code: (b) => `<pre${b.lang ? ` class="${b.lang}"` : ''}>${b.lines.map(escape).join('\n')}</pre>`,
	para: (b) => `<p>${inline(b.text)}</p>`,
};
export function main(): void {
	const src = [
		'# Title *one*',
		'',
		'Some **bold** text & `a < b`',
		'goes on [here](http://x.y/z) and [](q).',
		'- a',
		'  - b',
		'    - c',
		'  - d',
		'- e',
		'',
		'```ts',
		'if (a < b) "x";',
		'',
		'```',
		'1. first',
		'2. second',
	].join('\n');
	for (const b of parse(src)) console.log(b.kind, (render[b.kind] as (b: Block) => string)(b));
	console.log(parse('```\nopen'), parse(''));
}
