// Asynchronous code and state in the style of an everyday project: what is thrown stays the object it
// is through promises, and lists that cannot change keep the types of their items.
import { expect, it } from 'vitest';
import { reverseModules } from './index';
import { runVba } from './test-support/execute';

async function vba(files: Record<string, string>, entry: string) {
	const { modules, diagnostics } = reverseModules(
		Object.entries(files).map(([fileName, source]) => ({ fileName, source })),
	);
	expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	return { modules, printed: await runVba(modules, entry) };
}

it('keeps the error object a promise is rejected with', async () => {
	const { printed } = await vba(
		{
			'main.ts': `class HttpError extends Error { constructor(readonly status: number, m: string) { super(m); } }
async function load(id: number): Promise<string> {
	if (id > 1) throw new HttpError(404, \`no \${id}\`);
	return \`item \${id}\`;
}
export async function run(): Promise<void> {
	console.log(await load(1));
	try { await load(2); } catch (e) { if (e instanceof HttpError) console.log(e.status, e.message); }
	await load(3).catch((e: HttpError) => console.log('caught', e.status));
	const all = await Promise.allSettled([load(1), load(5)]);
	for (const x of all) console.log(x.status === 'fulfilled' ? x.value : (x.reason as HttpError).message);
	await Promise.resolve(1).then((n) => { if (n) throw new HttpError(500, 'boom'); }).catch((e) => console.log(e instanceof HttpError, e.status)).finally(() => console.log('end'));
}
`,
		},
		'main.run',
	);
	expect(printed).toEqual({
		lines: ['item 1', '404 no 2', 'caught 404', 'item 1', 'no 5', 'true 500', 'end'],
		error: null,
	});
});

it('gives a handler the error of Promise.reject, in a class of a file named like its field', async () => {
	const { modules, printed } = await vba(
		{
			'jobs.ts': `const later = (n: number): Promise<number> => new Promise((resolve) => setTimeout(() => resolve(n), n));
interface Job { name: string; run: () => Promise<number>; retries?: number }
class Queue {
	private readonly done: string[] = [];
	constructor(private readonly jobs: Job[]) {}
	async start(): Promise<void> {
		for (const job of this.jobs) await this.attempt(job);
	}
	private async attempt({ name, run, retries = 0 }: Job): Promise<void> {
		for (let i = 0; i <= retries; i++) {
			try {
				this.done.push(\`\${name}:\${await run()}\`);
				return;
			} catch (e) {
				console.log(name, i, e instanceof Error ? e.message : String(e));
				await later(1);
			}
		}
	}
	get report(): string { return this.done.join(); }
}
export async function run(): Promise<void> {
	let tries = 0;
	const q = new Queue([
		{ name: 'flaky', retries: 1, run: async () => { if (++tries < 2) throw new Error('no'); return tries; } },
		{ name: 'bad', run: () => Promise.reject(new Error('never')) },
	]);
	await q.start();
	console.log(q.report);
}
`,
		},
		'jobsModule.run',
	);
	expect(printed).toEqual({ lines: ['flaky 0 no', 'bad 0 never', 'flaky:2'], error: null });
	expect(modules.map((m) => m.name)).toContain('jobsModule');
});

it('reads state changes, an emitter and lists that cannot change', async () => {
	const { modules, printed } = await vba(
		{
			'state.ts': `export const LEVELS = ['debug', 'info', 'error'] as const;
export interface State { readonly items: Readonly<Record<string, number>>; readonly log: readonly string[] }
export function remove(state: State, id: string): State {
	const { [id]: gone, ...items } = state.items;
	return { items, log: [...state.log, \`-\${id}\${gone}\`] };
}
export class Emitter<T extends Record<string, unknown>> {
	private readonly handlers = new Map<keyof T, Set<(value: any) => void>>();
	on<K extends keyof T>(name: K, handler: (value: T[K]) => void): () => void {
		if (!this.handlers.has(name)) this.handlers.set(name, new Set());
		this.handlers.get(name)!.add(handler);
		return () => { this.handlers.get(name)?.delete(handler); };
	}
	emit<K extends keyof T>(name: K, value: T[K]): number {
		const list = this.handlers.get(name);
		list?.forEach((h) => h(value));
		return list?.size ?? 0;
	}
}
`,
			'start.ts': `import { Emitter, LEVELS, remove } from './state';
export function run(): void {
	const end = remove({ items: { a: 5, b: 1 }, log: ['+a'] }, 'b');
	console.log(Object.keys(end.items).join(), end.log.join(' '));
	const bus = new Emitter<{ log: string; tick: number }>();
	let ticks = 0;
	const stop = bus.on('tick', (n) => { ticks += n; });
	bus.on('log', (s) => console.log('log', s.toUpperCase()));
	console.log(bus.emit('tick', 2), bus.emit('log', 'hey'));
	stop();
	console.log(bus.emit('tick', 5), ticks);
	console.log(LEVELS.map((l) => l[0]!.toUpperCase() + l.slice(1)).join());
	const none: string[] = [];
	console.log([1, 2, 3].reverse().join(), none.length);
}
`,
		},
		'start.run',
	);
	expect(printed).toEqual({
		lines: ['a +a -b1', 'log HEY', '1 1', '0 2', 'Debug,Info,Error', '3,2,1 0'],
		error: null,
	});
	// \`x = Array\` without brackets is a syntax error in Excel.
	for (const m of modules)
		expect(m.code.replace(/"[^"\n]*"/g, '')).not.toMatch(/(?<!\.)\bArray\b(?!\()/);
});
