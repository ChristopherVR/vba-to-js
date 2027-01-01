import { FakeClock } from './clock';
import { GaveUp, Limiter, retry } from './retry';
export async function main(): Promise<void> {
	const clock = new FakeClock();
	const log: string[] = [];
	const a = retry(
		clock,
		(n) => {
			if (n < 2) throw new Error(`no ${n}`);
			return `ok ${n} at ${clock.now()}`;
		},
		{ on: (n, e) => log.push(`${n} ${(e as Error).message} ${clock.now()}`) },
	);
	const b = retry(
		clock,
		async () => {
			throw 'bad';
		},
		{ tries: 2, wait: () => 5 },
	).catch((e) => (e instanceof GaveUp ? `${e.name} ${e.tries} ${e.message}` : 'other'));
	await clock.run();
	console.log(await a, '/', await b, log);
	const limit = new Limiter(2);
	const order: string[] = [];
	const jobs = [30, 10, 20, 5].map((ms, i) =>
		limit.run(async () => {
			order.push(`+${i}@${clock.now()}`);
			await clock.sleep(ms);
			order.push(`-${i}@${clock.now()}`);
			return i * i;
		}),
	);
	await clock.run();
	console.log(await Promise.all(jobs), order.join(' '), clock.now());
}
