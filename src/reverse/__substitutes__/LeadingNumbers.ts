// parseInt and parseFloat: what follows the number, prefixes and bases.
export function main(): void {
	for (const s of [
		'12 34',
		'2d6',
		'1e3',
		' \t42px',
		'0x1F',
		'-7.9',
		'x',
		'+5',
		'99999999999',
		'.5',
	])
		console.log(s, parseInt(s) || 'none', parseFloat(s) || 'none');
	console.log(
		parseInt('ffffffff', 16),
		parseInt('0xFF', 16),
		parseInt('101', 2) + 1,
		parseInt('zz', 36),
		parseInt('12.9'),
		parseFloat('3.14abc'),
		parseFloat('2.5e2x'),
		parseInt('1 000'),
	);
	const n = parseInt('zz', 16);
	console.log(
		isNaN(n) ? 'bad' : n,
		Number.isNaN(parseInt('9', 8)),
		['1', '2', '3'].map((x) => parseInt(x, 10)),
		['a1', '0b1'].map((x) => parseInt(x, 16)),
	);
	const c = '#1e90ff';
	const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
	console.log(r, g, b, parseInt(String(7.8)), Math.trunc(-7.8));
}
