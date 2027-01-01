// Characters before the first and after the last of a text, which TypeScript reads as undefined.
const words = ['ab', 'c'];

function neighbours(rows: string[], x: number, y: number): number {
	let n = 0;
	for (let dy = -1; dy <= 1; dy++)
		for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && rows[y + dy]?.[x + dx] === '#') n++;
	return n;
}

function life(rows: string[]): string[] {
	return rows.map((r, y) =>
		[...r]
			.map((c, x) => {
				const n = neighbours(rows, x, y);
				return n === 3 || (n === 2 && c === '#') ? '#' : '.';
			})
			.join(''),
	);
}

function unique(s: string): string {
	let out = '';
	for (let i = 0; i < s.length; i++) if (s[i] !== s[i - 1]) out += s[i];
	return out;
}

const at = (s: string, i: number): string => s[i] ?? 'none';

export function main(): void {
	const once = life(['.....', '.....', '.###.', '.....', '.....']);
	console.log(once.join('/'), life(once)[2]);
	console.log(unique('aabccc'), at('abc', -1), at('abc', 0), at('abc', 3));
	console.log(
		words[0]?.[-1] === undefined,
		words[0]?.[7] === undefined,
		words[1]![-1] === undefined,
	);
	let i = -1;
	console.log('abc'[i] ? 'some' : 'nothing', 'abc'[i + 1] === 'a');
}
