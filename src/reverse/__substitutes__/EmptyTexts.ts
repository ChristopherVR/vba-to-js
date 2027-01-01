// An empty text split is one empty item, items that may not be there, and `at` of any value.
const fields = (line: string): string[] => line.split(',');
const any = (x: any): any => x;

class Grid {
	at(row: number): string {
		return `row ${row}`;
	}
}

function dateOf(text: string): string {
	const [, y, m] = /^(\d+)-(\d+)$/.exec(text)?.map(Number) ?? [];
	return y === undefined || m === undefined ? 'no date' : `${m}/${y}`;
}

const frozen = Object.freeze([3, 4]);

export function main(): void {
	console.log(fields('').length, fields('a,').length, ''.split('').length);
	const [first] = fields('');
	console.log(first === '', ''.split(',').map(Number)[0]);
	for (const part of fields('')) console.log(`[${part}]`);
	const blank = '';
	console.log(blank.split('\n').length, blank.split(/,/).length, 'x y'.split(' ').length);
	console.log(dateOf('2024-02'), dateOf('soon'));
	console.log(any([1, 2]).at(-1), any('xy').at(0), any(new Grid()).at(3), any('x').at(9));
	const prices = [1234.5];
	console.log(prices[0]!.toLocaleString('en-US'), (any(20) as number).toString(2));
	console.log(frozen.length, [...frozen, 5].join());
}
