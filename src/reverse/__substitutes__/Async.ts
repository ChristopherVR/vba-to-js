// async functions and await run synchronously.
async function fetchValue(n: number): Promise<number> {
	return n * 2;
}

async function total(): Promise<number> {
	const a = await fetchValue(1);
	const b = await fetchValue(2);
	return a + b;
}

export async function main(): Promise<void> {
	console.log('total', await total());
}
