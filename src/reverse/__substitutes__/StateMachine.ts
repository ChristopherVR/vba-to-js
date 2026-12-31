// A table of handlers, tuples that they give, and listeners that can leave.
type State = 'idle' | 'loading' | 'ready' | 'failed';
type Ev =
	| { type: 'load'; url: string }
	| { type: 'done'; items: string[] }
	| { type: 'fail'; reason: string; code?: number }
	| { type: 'reset' };
interface Ctx {
	url: string | null;
	items: readonly string[];
	tries: number;
	error?: string | undefined;
}
type Handler<E extends Ev = Ev> = (ctx: Ctx, ev: E) => [State, Ctx];
const table: { [S in State]?: { [K in Ev['type']]?: Handler<any> } } = {
	idle: { load: (c, e) => ['loading', { ...c, url: e.url, tries: c.tries + 1 }] },
	loading: {
		done: (c, e) => ['ready', { ...c, items: [...c.items, ...e.items], error: undefined }],
		fail: (c, e) =>
			c.tries < 3
				? ['loading', { ...c, tries: c.tries + 1 }]
				: ['failed', { ...c, error: `${e.reason} (${e.code ?? 'no code'})` }],
	},
	ready: {
		reset: (c) => ['idle', { ...c, items: [], url: null }],
		load: (c, e) => ['loading', { ...c, url: e.url }],
	},
	failed: { reset: (c) => ['idle', { ...c, tries: 0, error: undefined }] },
};
class Machine {
	private readonly log: string[] = [];
	private listeners = new Set<(s: State, c: Ctx) => void>();
	constructor(
		public state: State = 'idle',
		public ctx: Ctx = { url: null, items: [], tries: 0 },
	) {}
	send(ev: Ev): this {
		const h = table[this.state]?.[ev.type];
		if (!h) {
			this.log.push(`ignored ${ev.type} in ${this.state}`);
			return this;
		}
		const from = this.state;
		[this.state, this.ctx] = h(this.ctx, ev);
		this.log.push(`${from} -> ${this.state}`);
		this.listeners.forEach((l) => l(this.state, this.ctx));
		return this;
	}
	watch(l: (s: State, c: Ctx) => void): () => boolean {
		this.listeners.add(l);
		return () => this.listeners.delete(l);
	}
	get history(): string {
		return this.log.map((l, i) => `${String(i + 1).padStart(2, '0')} ${l}`).join('\n');
	}
}
export function main(): void {
	const m = new Machine();
	let seen = 0;
	const off = m.watch((s, c) => {
		seen++;
		console.log(s, c.items.length, c.url ?? '-');
	});
	m.send({ type: 'done', items: [] })
		.send({ type: 'load', url: 'a.json' })
		.send({ type: 'fail', reason: 'timeout' })
		.send({ type: 'done', items: ['x', 'y'] });
	console.log(off(), off());
	m.send({ type: 'load', url: 'b.json' })
		.send({ type: 'fail', reason: 'gone', code: 410 })
		.send({ type: 'fail', reason: 'gone', code: 410 });
	console.log(m.history);
	console.log(m.ctx, seen);
	m.send({ type: 'reset' });
	console.log(m.state, JSON.stringify(m.ctx));
}
