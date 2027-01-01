// Async pipeline: batches, retries, abort and ordering
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
class Aborted extends Error {
	override name = 'Aborted';
}
async function* source(n: number): AsyncGenerator<number> {
	for (let i = 1; i <= n; i++) {
		if (i % 3 === 0) await sleep(1);
		yield i;
	}
}
async function* batch<T>(src: AsyncIterable<T>, size: number): AsyncGenerator<T[]> {
	let b: T[] = [];
	for await (const x of src) {
		b.push(x);
		if (b.length === size) {
			yield b;
			b = [];
		}
	}
	if (b.length) yield b;
}
async function retry<T>(f: (attempt: number) => Promise<T>, times = 3): Promise<T> {
	let last: unknown;
	for (let i = 1; i <= times; i++) {
		try {
			return await f(i);
		} catch (e) {
			if (e instanceof Aborted) throw e;
			last = e;
			await sleep(i);
		}
	}
	throw new Error(`gave up: ${(last as Error).message}`, { cause: last });
}
export async function main(): Promise<void> {
	const log: string[] = [];
	const fails = new Map([
		[4, 1],
		[6, 9],
	]);
	const work = (x: number): Promise<number> =>
		retry(async (a) => {
			const left = fails.get(x) ?? 0;
			if (left > 0) {
				fails.set(x, left - 1);
				log.push(`${x}!${a}`);
				throw new Error(`bad ${x}`);
			}
			await sleep(x % 2);
			return x * x;
		});
	let sum = 0;
	for await (const b of batch(source(7), 3)) {
		const rs = await Promise.allSettled(b.map(work));
		for (const [i, r] of rs.entries())
			if (r.status === 'fulfilled') sum += r.value;
			else log.push(`${b[i]}:${(r.reason as Error).message}`);
		log.push(`[${b}]`);
	}
	console.log(sum, log);
	const first = await Promise.race([sleep(20).then(() => 'slow'), sleep(1).then(() => 'fast')]);
	const any = await Promise.any([Promise.reject(new Error('x')), sleep(1).then(() => 'any')]);
	console.log(first, any);
	try {
		await retry(async () => {
			throw new Aborted('stop');
		});
	} catch (e) {
		console.log((e as Error).name, (e as Error).message, e instanceof Aborted);
	} finally {
		console.log('done');
	}
	const order: number[] = [];
	await Promise.all(
		[3, 1, 2].map(async (n) => {
			await sleep(n * 4);
			order.push(n);
		}),
	);
	console.log(order);
}
