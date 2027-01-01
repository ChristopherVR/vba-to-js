// Character codes past the end of a text, which are NaN, and the length of a list in a copied value.
const TABLE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function base64(text: string): string {
	let out = '';
	for (let i = 0; i < text.length; i += 3) {
		const [a = 0, b = NaN, c = NaN] = [0, 1, 2].map((k) => text.charCodeAt(i + k));
		out += TABLE[a >> 2]! + TABLE[((a & 3) << 4) | (b >> 4)]!;
		out += isNaN(b) ? '=' : TABLE[((b & 15) << 2) | (c >> 6)]!;
		out += isNaN(c) ? '=' : TABLE[c & 63]!;
	}
	return out;
}

interface Task {
	id: number;
	needs: number[];
}

export function main(): void {
	console.log(['a', 'ab', 'abc', 'Hello!'].map(base64));
	const text = 'ab';
	const past = text.charCodeAt(5);
	const last = text.charCodeAt(1);
	console.log(isNaN(past), isNaN(last), isNaN(text.charCodeAt(-1)), last);
	console.log(past >> 4, past | 3, past & 7, ~past, past ^ last, past >>> 1, last << 2);
	let n = Number('many');
	if (Number.isNaN(n)) n |= 0;
	console.log(n);

	const rows = Array.from({ length: 2 }, (_, i): Task => ({ id: i, needs: [i, i + 1] }));
	const copy = structuredClone(rows);
	copy[0]!.needs.length = 0;
	copy[1]!.needs.length = 1;
	console.log(rows[0], copy);
}
