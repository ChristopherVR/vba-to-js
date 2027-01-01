// Roman numerals, numbers in words, bases, Base64, CRC and big numbers.
const ROMAN = [
	[1000, 'M'],
	[900, 'CM'],
	[500, 'D'],
	[400, 'CD'],
	[100, 'C'],
	[90, 'XC'],
	[50, 'L'],
	[40, 'XL'],
	[10, 'X'],
	[9, 'IX'],
	[5, 'V'],
	[4, 'IV'],
	[1, 'I'],
] as const;
const roman = (n: number) => {
	let s = '';
	for (const [v, r] of ROMAN)
		while (n >= v) {
			s += r;
			n -= v;
		}
	return s;
};
const words = [
	'zero',
	'one',
	'two',
	'three',
	'four',
	'five',
	'six',
	'seven',
	'eight',
	'nine',
	'ten',
	'eleven',
	'twelve',
	'thirteen',
	'fourteen',
	'fifteen',
	'sixteen',
	'seventeen',
	'eighteen',
	'nineteen',
];
const tens = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
function spell(n: number): string {
	if (n < 0) return 'minus ' + spell(-n);
	if (n < 20) return words[n]!;
	if (n < 100) return tens[Math.floor(n / 10)]! + (n % 10 ? '-' + words[n % 10] : '');
	if (n < 1000)
		return `${words[Math.trunc(n / 100)]} hundred${n % 100 ? ' and ' + spell(n % 100) : ''}`;
	for (const [size, name] of [
		[1e6, 'million'],
		[1e3, 'thousand'],
	] as [number, string][])
		if (n >= size)
			return `${spell(Math.floor(n / size))} ${name}${n % size ? ' ' + spell(n % size) : ''}`;
	return '?';
}
const toBase = (n: number, b: number, w = 0) => n.toString(b).toUpperCase().padStart(w, '0');
const bytes = (s: string) => Array.from(s, (c) => c.charCodeAt(0) & 0xff);
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function base64(b: number[]): string {
	let out = '';
	for (let i = 0; i < b.length; i += 3) {
		const n = (b[i]! << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
		out +=
			B64[(n >> 18) & 63]! +
			B64[(n >> 12) & 63] +
			(i + 1 < b.length ? B64[(n >> 6) & 63] : '=') +
			(i + 2 < b.length ? B64[n & 63] : '=');
	}
	return out;
}
function crc32(b: number[]): number {
	let c = ~0;
	for (const x of b) {
		c ^= x;
		for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
	}
	return ~c >>> 0;
}
const factorial = (n: bigint): bigint => (n <= 1n ? 1n : n * factorial(n - 1n));
const human = (n: number) => {
	const u = ['B', 'kB', 'MB', 'GB'];
	let i = 0;
	while (n >= 1024 && i < u.length - 1) {
		n /= 1024;
		i++;
	}
	return `${i ? n.toFixed(1) : n} ${u[i]}`;
};
export function main(): void {
	console.log([1994, 2027, 4, 9].map(roman).join(' '));
	for (const n of [0, 13, 42, 100, 219, 1001, 25013, 3000007, -8]) console.log(n, spell(n));
	console.log(
		toBase(255, 2, 10),
		toBase(48879, 16),
		toBase(35, 36),
		parseInt('ff', 16) + parseInt('101', 2),
	);
	console.log(base64(bytes('Hello, World!')), base64(bytes('ab')), base64(bytes('abc')));
	console.log(crc32(bytes('123456789')).toString(16), crc32([]));
	console.log(String(factorial(20n)), [512, 2048, 5e6, 3.2e9].map(human));
	console.log(
		(1234567.891).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ','),
		(0.1 + 0.2).toFixed(10),
	);
	console.log(
		parseFloat('12.5px'),
		Number(''),
		+'0x1F',
		Number.parseInt('08'),
		(25).toString().length,
		Math.hypot(3, 4),
		Math.sign(-3),
		Math.cbrt(27),
	);
}
