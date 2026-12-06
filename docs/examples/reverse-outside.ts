import { reverseModule } from 'vba-to-js/reverse';

const result = reverseModule({
	fileName: 'Odd.ts',
	source: [
		'export function Keys(o: object): void {',
		'\tfor (const k in o) {',
		'\t\tif (k === "skip") continue;',
		'\t}',
		'\tconst twice = (n: number) => n * 2;',
		'}',
	].join('\n'),
});

for (const d of result.diagnostics) {
	console.log(`${d.module}:${d.span.start.line}:${d.span.start.column}`, d.severity, d.code);
	console.log(' ', d.message);
}
