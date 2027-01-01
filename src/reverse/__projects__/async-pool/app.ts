// An async pipeline with retries, a pool and cleanup.
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
class Retry extends Error {
	constructor(
		readonly tries: number,
		readonly cause2: unknown,
	) {
		super(`gave up after ${tries}`);
	}
}
async function retry<T>(f: (n: number) => Promise<T>, max = 3): Promise<T> {
	let last: unknown;
	for (let n = 1; n <= max; n++) {
		try {
			return await f(n);
		} catch (e) {
			last = e;
			await sleep(1);
		}
	}
	throw new Retry(max, last);
}
async function pool<T, R>(
	xs: readonly T[],
	size: number,
	f: (x: T, i: number) => Promise<R>,
): Promise<R[]> {
	const out: R[] = [];
	let next = 0;
	const work = async () => {
		while (next < xs.length) {
			const i = next++;
			out[i] = await f(xs[i]!, i);
		}
	};
	await Promise.all(Array.from({ length: size }, work));
	return out;
}
class Conn {
	static open = 0;
	readonly id = ++Conn.open;
	constructor(private readonly log: string[]) {
		log.push(`open ${this.id}`);
	}
	async query(q: string) {
		await sleep(0);
		if (q.includes('!')) throw new RangeError(`bad ${q}`);
		return q.length;
	}
	close() {
		this.log.push(`close ${this.id}`);
	}
}
async function using<T>(log: string[], f: (c: Conn) => Promise<T>) {
	const c = new Conn(log);
	try {
		return await f(c);
	} finally {
		c.close();
	}
}
export async function main(): Promise<void> {
	const log: string[] = [];
	console.log(
		await retry(async (n) => {
			if (n < 3) throw new Error(`try ${n}`);
			return n * 10;
		}),
	);
	try {
		await retry(async () => {
			throw new TypeError('no');
		}, 2);
	} catch (e) {
		if (e instanceof Retry) console.log(e.message, (e.cause2 as Error).name);
	}
	console.log(
		await pool([3, 1, 2], 2, async (x, i) => {
			await sleep(x);
			return x * 10 + i;
		}),
	);
	console.log(await using(log, (c) => c.query('abc')));
	await using(log, (c) => c.query('a!')).catch((e: Error) => log.push(`${e}`));
	console.log(log);
	const rs = await Promise.allSettled([sleep(1).then(() => 'ok'), Promise.reject(new Error('x'))]);
	console.log(rs.map((r) => (r.status === 'fulfilled' ? r.value : (r.reason as Error).message)));
	console.log(await Promise.race([sleep(20).then(() => 'slow'), sleep(1).then(() => 'fast')]));
}
