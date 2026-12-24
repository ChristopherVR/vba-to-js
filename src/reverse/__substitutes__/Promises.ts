// Promises settled later, and what waits for them, in the order TypeScript runs it.
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function load(id: number): Promise<number> {
	console.log(`start ${id}`);
	await wait(10 * id);
	if (id > 5) throw new Error(`no ${id}`);
	console.log(`loaded ${id}`);
	return id * 2;
}

async function rows(): Promise<number> {
	let total = 0;
	for (const id of [1, 2]) {
		total += await load(id);
	}
	return total;
}

export async function main(): Promise<void> {
	console.log('a');
	Promise.resolve(3).then((n) => console.log('then', n));
	queueMicrotask(() => console.log('job'));
	console.log('b');
	const both = await Promise.all([load(2), load(1)]);
	console.log(both.join(','));
	const later = rows();
	console.log('goes on');
	console.log(await later);
	try {
		await load(6);
	} catch (e) {
		console.log('caught', (e as Error).message);
	}
	const settled = await Promise.allSettled([load(1), load(7)]);
	console.log(settled.map((s) => s.status).join(' '));
	console.log(await Promise.race([wait(20).then(() => 'slow'), wait(5).then(() => 'fast')]));
	console.log(await Promise.any([Promise.reject(new Error('x')), Promise.resolve(8)]));
	await load(8)
		.then((n) => n + 1)
		.catch((e: Error) => console.log('failed', e.message))
		.finally(() => console.log('done'));
}
