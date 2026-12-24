// Values joined as text: items that are no text, null, arrays in arrays, and arrays that may be null.
function pick(on: boolean): boolean[] { return [on, !on]; }
export function main(): void {
	console.log([true, false].join(), pick(true).join('-'));
	const mixed: (string | number | boolean | null | undefined)[] = ['a', 1, true, null, undefined, 2.5];
	console.log(mixed.join('|'));
	console.log(String(mixed), `${pick(false)}`);
	console.log([0.1, 7, -0.5].join(' '), [[1, 2], [3]].join(';'));
	console.log([].join(',') === '', [null].join('x') === '');
	const n: number[] = [0.25, 3];
	console.log(n.join('/'), 'v' + n);
	const nul: number[] | null = null as number[] | null;
	const k: number[] | null = nul;
	console.log(k === null);
}
