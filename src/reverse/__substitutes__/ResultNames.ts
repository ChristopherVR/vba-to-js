// A variable named `result` with a value of its own, and names that differ only by case.
const KEY = `k${String(1)}`;

function four(): number {
	const result = 4;
	console.log(KEY);
	return result;
}

function from(n: number): number {
	let result = n + 1;
	if (n > 1) result = result * 2;
	return result;
}

export function main(): void {
	console.log(four(), from(1), from(2));
	for (const key of ['a', 'b']) console.log(key, KEY);
	console.log(['x'].map((key) => key + KEY).join());
}
