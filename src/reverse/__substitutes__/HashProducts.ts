// Math.imul: the low 32 bits of a product, as hash functions use it.
function hash(s: string): number {
	let h = 2166136261;
	for (let i = 0; i < s.length; i++) {
		h ^= s.charCodeAt(i);
		h = Math.imul(h, 16777619);
	}
	return h >>> 0;
}
export function main(): void {
	console.log(
		hash('hello'),
		hash(''),
		Math.imul(0x7fffffff, 3),
		Math.imul(-5, 12),
		Math.imul(0xffffffff, 5),
		Math.imul(65537, 65537),
		Math.imul(-2147483648, -1),
	);
}
