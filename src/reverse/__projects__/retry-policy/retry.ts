import type { Clock } from './clock';
export class GaveUp extends Error {
	constructor(
		readonly tries: number,
		readonly last: unknown,
	) {
		super(`gave up after ${tries}: ${last instanceof Error ? last.message : last}`);
		this.name = 'GaveUp';
	}
}
export interface Options {
	tries?: number;
	wait?: (n: number) => number;
	on?: (n: number, e: unknown) => void;
}
export async function retry<T>(
	clock: Clock,
	work: (n: number) => Promise<T> | T,
	{ tries = 3, wait = (n) => 2 ** n * 10, on }: Options = {},
): Promise<T> {
	let last: unknown;
	for (let n = 0; n < tries; n++) {
		try {
			return await work(n);
		} catch (e) {
			last = e;
			on?.(n, e);
			if (n < tries - 1) await clock.sleep(wait(n));
		}
	}
	throw new GaveUp(tries, last);
}
export class Limiter {
	private active = 0;
	private readonly queue: (() => void)[] = [];
	constructor(private readonly max: number) {}
	async run<T>(work: () => Promise<T>): Promise<T> {
		if (this.active >= this.max) await new Promise<void>((go) => this.queue.push(go));
		this.active++;
		try {
			return await work();
		} finally {
			this.active--;
			this.queue.shift()?.();
		}
	}
}
