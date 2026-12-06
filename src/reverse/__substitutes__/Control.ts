// switch, try/catch/finally, throw, labelled loops.
function grade(score: number): string {
	switch (true) {
		case score >= 90:
			return 'A';
		case score >= 80:
			return 'B';
		default:
			return 'C';
	}
}

function kind(n: number): string {
	let out = '';
	switch (n) {
		// @ts-expect-error: case 1 falls through to case 2 on purpose
		case 1:
			out += 'one ';
		case 2:
			out += 'small';
			break;
		case 3:
		case 4:
			out = 'medium';
			break;
		default:
			out = 'large';
	}
	return out;
}

function divide(a: number, b: number): number {
	if (b === 0) throw new Error('division by zero');
	return a / b;
}

function safeDivide(a: number, b: number): string {
	try {
		return 'ok ' + divide(a, b);
	} catch (e) {
		return 'failed: ' + (e as Error).message;
	} finally {
		console.log('finally', a, b);
	}
}

function find(grid: number[][], wanted: number): string {
	let found = 'none';
	search: for (let r = 0; r < grid.length; r++) {
		for (let c = 0; c < grid[r]!.length; c++) {
			if (grid[r]![c] === wanted) {
				found = r + ',' + c;
				break search;
			}
		}
	}
	return found;
}

export function main(): void {
	console.log(grade(95), grade(85), grade(10));
	console.log(kind(1), kind(2), kind(3), kind(9));
	console.log(safeDivide(6, 3));
	console.log(safeDivide(1, 0));
	try {
		try {
			throw new Error('inner');
		} finally {
			console.log('cleanup');
		}
	} catch (e) {
		console.log('outer caught', (e as Error).message);
	}
	console.log(
		find(
			[
				[1, 2],
				[3, 4],
			],
			3,
		),
	);
	let i = 0;
	while (true) {
		i++;
		if (i % 2 === 0) continue;
		if (i > 5) break;
		console.log('odd', i);
	}
}
