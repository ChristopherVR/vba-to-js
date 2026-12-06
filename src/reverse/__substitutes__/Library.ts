// String, array, Math and Number methods.
export function main(): void {
	const s = '  Hello, World  ';
	const t = s.trim();
	console.log(t.toUpperCase(), t.toLowerCase(), t.length);
	console.log(
		t.indexOf('o'),
		t.lastIndexOf('o'),
		t.includes('World'),
		t.startsWith('Hell'),
		t.endsWith('!'),
	);
	console.log(t.slice(0, 5), t.slice(-5), t.substring(7), t.charAt(1), t[4]);
	console.log(t.replace('World', 'There'), t.split(', ').join('|'), 'ab'.repeat(3));
	console.log(
		'7'.padStart(3, '0'),
		'x'.padEnd(3, '-') + '|',
		t.charCodeAt(0),
		String.fromCharCode(65),
	);

	const xs = [3, 1, 2];
	xs.push(4, 5);
	const last = xs.pop();
	const firstItem = xs.shift();
	xs.unshift(0);
	console.log(xs.join(','), last, firstItem, xs.length);
	console.log(xs.indexOf(2), xs.includes(9), xs.slice(1, 3).join(','), xs.concat([9, 9]).join(','));
	const removed = xs.splice(1, 1, 7, 8);
	console.log(xs.join(','), removed.join(','), xs.reverse().join(','));
	console.log(xs.at(-1), Array.from({ length: 3 }, (_, i) => i * i).join(','));

	console.log(Math.max(1, 5, 3), Math.min(4, 2), Math.abs(-3), Math.floor(2.7), Math.ceil(2.1));
	console.log(Math.round(2.5), Math.round(3.5), Math.sqrt(16), Math.pow(2, 10), 2 ** 3);
	console.log(
		Number('12') + 1,
		parseInt('42px'),
		parseFloat('2.5'),
		Number.isInteger(4),
		(3.14159).toFixed(2),
	);
	console.log(String(12) + '!', (255).toString(16), Math.trunc(-2.5), Math.sign(-4));
}
