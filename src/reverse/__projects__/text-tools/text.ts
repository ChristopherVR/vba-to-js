export const words = (s: string) => s.toLowerCase().match(/[a-z']+/g) ?? [];
export const title = (s: string) => s.replace(/\b[a-z]/g, (c) => c.toUpperCase());
export const camel = (s: string) =>
	s
		.replace(/[-_\s]+(.)?/g, (_, c?: string) => c?.toUpperCase() ?? '')
		.replace(/^./, (c) => c.toLowerCase());
export const kebab = (s: string) =>
	s
		.replace(/([a-z\d])([A-Z])/g, '$1-$2')
		.replace(/[\s_]+/g, '-')
		.toLowerCase();
export const truncate = (s: string, n: number, end = '...') =>
	s.length <= n ? s : s.slice(0, n - end.length).trimEnd() + end;
export function wrap(s: string, width: number): string[] {
	const lines: string[] = [];
	let line = '';
	for (const w of s.split(/\s+/)) {
		if (line && (line + ' ' + w).length > width) {
			lines.push(line);
			line = w;
		} else line += (line && ' ') + w;
	}
	return line ? [...lines, line] : lines;
}
export function distance(a: string, b: string): number {
	let row = Array.from({ length: b.length + 1 }, (_, i) => i);
	for (let i = 1; i <= a.length; i++) {
		const next = [i];
		for (let j = 1; j <= b.length; j++)
			next[j] = Math.min(
				next[j - 1]! + 1,
				row[j]! + 1,
				row[j - 1]! + Number(a[i - 1] !== b[j - 1]),
			);
		row = next;
	}
	return row[b.length]!;
}
export const table = (rows: readonly (readonly (string | number)[])[], gap = '  ') => {
	const w = rows[0]!.map((_, c) => Math.max(...rows.map((r) => `${r[c]}`.length)));
	return rows
		.map((r) =>
			r
				.map((v, c) => (typeof v === 'number' ? `${v}`.padStart(w[c]!) : v.padEnd(w[c]!)))
				.join(gap)
				.trimEnd(),
		)
		.join('\n');
};
export const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const highlight = (s: string, ...terms: string[]) =>
	s.replace(new RegExp(terms.map(escapeRe).join('|'), 'gi'), '[$&]');
export const slug = (s: string) =>
	s
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-|-$/g, '');
