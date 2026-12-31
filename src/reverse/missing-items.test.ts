// What `shift` and `pop` leave of an empty list of objects, one step of a list's iterator, and the
// reasons of rejected promises in a program that has errors as objects.
import { expect, it } from 'vitest';
import { reverseModules } from './index';
import { runVba } from './test-support/execute';

async function printed(source: string): Promise<unknown> {
	const { modules, diagnostics } = reverseModules([{ fileName: 'app.ts', source }]);
	expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	return runVba(modules, 'app.run');
}

it('gives undefined once a list of objects is empty', async () => {
	expect(
		await printed(`
class P { constructor(readonly x: number) {} }
const wait = (n: number): Promise<number> => new Promise((ok) => setTimeout(() => ok(n), n));
export async function run(): Promise<void> {
	const ps = [new P(1), new P(2)];
	for (let p = ps.shift(); p; p = ps.shift()) console.log(p.x);
	console.log(ps.pop() === undefined, ps.pop()?.x ?? 'none');
	const jobs: (() => Promise<number>)[] = [() => wait(1), () => wait(2)];
	for (let job = jobs.shift(); job; job = jobs.shift()) console.log('job', await job());
	const last: P[] = [new P(7)];
	console.log(last.pop()!.x);
}
`),
	).toEqual({ lines: ['1', '2', 'true none', 'job 1', 'job 2', '7'], error: null });
});

it('takes one step of the iterator of a list', async () => {
	expect(
		await printed(`
class Lru { private readonly map = new Map<string, number>();
	put(k: string): void { this.map.set(k, 1); if (this.map.size > 2) this.map.delete(this.map.keys().next().value as string); }
	keys(): string[] { return [...this.map.keys()]; } }
export function run(): void {
	const lru = new Lru();
	for (const k of ['a', 'b', 'c']) lru.put(k);
	console.log(lru.keys().join());
	const m = new Map([['k', 1], ['l', 2]]);
	console.log(m.values().next().value, m.keys().next().done, new Set<number>().values().next().value);
	const it = m.keys(); it.next();
	console.log(it.next().value, m.keys().next());
}
`),
	).toEqual({ lines: ['b,c', '1 false undefined', "l { value: 'k', done: false }"], error: null });
});

it('rejects with an error object where errors are objects', async () => {
	expect(
		await printed(`
class Odd extends Error {}
const f = async (n: number): Promise<number> => { if (n > 1) throw new Error('no ' + n); if (n < 0) throw new Odd('odd'); return n; };
export async function run(): Promise<void> {
	for (const r of await Promise.allSettled([f(1), f(2)])) console.log(r.status, r.status === 'fulfilled' ? r.value : (r.reason as Error).message);
	console.log(await f(3).catch((e) => e.message), await f(-1).catch((e) => e instanceof Odd));
	await f(4).then((n) => console.log(n), (e) => console.log(e instanceof Error, String(e)));
	try { await Promise.any([f(5)]); } catch (e) { console.log((e as Error).message); }
}
`),
	).toEqual({
		lines: [
			'fulfilled 1',
			'rejected no 2',
			'no 3 true',
			'true Error: no 4',
			'All promises were rejected',
		],
		error: null,
	});
});
