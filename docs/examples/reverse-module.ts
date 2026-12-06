import { reverseModule } from 'vba-to-js/reverse';

// Hand-written TypeScript inside the subset the reverse translator reads.
const result = reverseModule({
	fileName: 'Stats.ts',
	source: [
		"import { type Double, type Long } from 'vba-to-js/helpers';",
		'',
		'// The mean of the first n squares.',
		'export function MeanOfSquares(n: Long): Double {',
		'\tlet total: Double = 0;',
		'\tfor (let i: Long = 1; i <= n; i++) {',
		'\t\ttotal = total + i * i;',
		'\t}',
		'\treturn total / n;',
		'}',
	].join('\n'),
});

console.log(result.fileName);
console.log(result.code);
console.log(`${result.diagnostics.length} diagnostics`);
