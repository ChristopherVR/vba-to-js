import { reverseModule } from 'vba-to-js/reverse';

const result = reverseModule({
	fileName: 'Odd.ts',
	source: [
		'export function Total(o: Record<string, number>): number {',
		'\tlet total = 0;',
		'\tfor (const k in o) {',
		'\t\tif (k === "skip") continue;',
		'\t\ttotal += o[k]!;',
		'\t}',
		'\tconst twice = (n: number) => n * 2;',
		'\treturn twice(total);',
		'}',
		'export function Later(code: string): void {',
		'\teval(code);',
		'}',
	].join('\n'),
});

for (const d of result.diagnostics) {
	console.log(`${d.module}:${d.span.start.line}:${d.span.start.column}`, d.severity, d.code);
	console.log(' ', d.message);
}
console.log(result.code);
