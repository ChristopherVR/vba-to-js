// Template literals, the conditional operator, optional chaining, ??, destructuring and spread.
interface Point {
	x: number;
	y: number;
	label?: string;
}

function describe(p: Point | null): string {
	const name = p?.label ?? 'unnamed';
	return `${name} at ${p?.x ?? 0},${p?.y ?? 0}`;
}

function sum(...values: number[]): number {
	let total = 0;
	for (const v of values) total += v;
	return total;
}

function noisy(n: number): number {
	console.log('evaluated', n);
	return n;
}

export function main(): void {
	const p: Point = { x: 2, y: 3 };
	console.log(describe(p));
	console.log(describe(null));
	console.log(describe({ x: 1, y: 1, label: 'corner' }));

	const n = 7;
	console.log(n % 2 === 0 ? 'even' : 'odd');
	const picked = n > 5 ? noisy(1) : noisy(2);
	console.log('picked', picked);

	const { x, y } = p;
	console.log(x + y);
	const [first, , third = 30, ...rest] = [1, 2, undefined, 4, 5];
	console.log(first, third, rest.join('+'));
	let a = 1;
	let b = 2;
	[a, b] = [b, a];
	console.log(a, b);

	const more = [...rest, 6, ...[7, 8]];
	console.log(more.join(','));
	console.log(sum(...more), sum(1, 2, 3), sum());
	const q = { ...p, label: 'copy' };
	console.log(describe(q));

	let cache: string | undefined;
	cache ??= 'filled';
	cache ??= 'ignored';
	console.log(cache);
	let count = 0;
	count ||= 5;
	console.log(count, n > 3 && n < 10, n < 3 || n === 7);
}
