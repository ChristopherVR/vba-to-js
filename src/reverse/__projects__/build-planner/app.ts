// A build planner with async steps, retries and a log.
interface Step {
	name: string;
	needs?: readonly string[];
	run(): Promise<number> | number;
}
class BuildError extends AggregateError {
	constructor(
		readonly failed: string[],
		errors: unknown[],
	) {
		super(errors, failed.join() + ' failed');
		this.name = 'BuildError';
	}
}
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function retry<T>(n: number, f: (i: number) => T | Promise<T>): Promise<T> {
	for (let i = 1; ; i++)
		try {
			return await f(i);
		} catch (e) {
			if (i >= n) throw e;
			await sleep(1);
		}
}
async function build(
	steps: readonly Step[],
	log: (s: string) => void,
): Promise<Record<string, number>> {
	const done: Record<string, number> = {};
	const left = new Map(steps.map((s) => [s.name, s]));
	while (left.size) {
		const ready = [...left.values()].filter((s) => (s.needs ?? []).every((n) => n in done));
		if (!ready.length) throw new Error('cycle: ' + [...left.keys()].join());
		const rs = await Promise.allSettled(ready.map((s) => retry(2, () => s.run())));
		const bad: [string, unknown][] = [];
		rs.forEach((r, i) => {
			const { name } = ready[i]!;
			left.delete(name);
			if (r.status === 'fulfilled') done[name] = r.value;
			else bad.push([name, r.reason]);
			log(name + ':' + r.status);
		});
		if (bad.length)
			throw new BuildError(
				bad.map(([n]) => n),
				bad.map(([, e]) => e),
			);
	}
	return done;
}
export async function main(): Promise<void> {
	const log: string[] = [];
	let tries = 0;
	const steps: Step[] = [
		{ name: 'lib', run: () => 1 },
		{
			name: 'app',
			needs: ['lib', 'css'],
			run: async () => {
				await sleep(2);
				return 3;
			},
		},
		{
			name: 'css',
			async run() {
				if (++tries < 2) throw new Error('flaky');
				return 2;
			},
		},
	];
	console.log(await build(steps, (s) => log.push(s)), log, tries);
	try {
		await build(
			[
				{ name: 'a', needs: ['b'], run: () => 0 },
				{ name: 'b', needs: ['a'], run: () => 0 },
			],
			() => {},
		);
	} catch (e) {
		console.log((e as Error).message);
	}
	await build(
		[
			{
				name: 'x',
				run() {
					throw new TypeError('bad x');
				},
			},
		],
		() => {},
	).catch((e: BuildError) => console.log(e.name, e.failed, e.errors.length, e.errors[0].message));
}
