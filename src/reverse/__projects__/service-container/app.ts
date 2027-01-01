// Dependency injection with lifetimes, symbols and errors
type Factory<T> = (c: Container) => T;
enum Life {
	Transient,
	Singleton,
	Scoped,
}
class Token<T> {
	declare readonly _t: T;
	constructor(readonly name: string) {}
	toString(): string {
		return `Token(${this.name})`;
	}
}
class ResolveError extends Error {
	constructor(
		readonly path: readonly string[],
		cause?: unknown,
	) {
		super(path.join(' -> '));
		this.name = 'ResolveError';
		if (cause !== undefined) this.cause = cause;
	}
}
class Container {
	private readonly regs = new Map<Token<unknown>, { life: Life; make: Factory<unknown> }>();
	private readonly cache = new Map<Token<unknown>, unknown>();
	private readonly stack: string[] = [];
	constructor(private readonly parent?: Container) {}
	bind<T>(t: Token<T>, make: Factory<T>, life = Life.Transient): this {
		this.regs.set(t, { life, make });
		return this;
	}
	private find(t: Token<unknown>): { life: Life; make: Factory<unknown>; owner: Container } | null {
		const r = this.regs.get(t);
		return r ? { ...r, owner: this } : (this.parent?.find(t) ?? null);
	}
	get<T>(t: Token<T>): T {
		if (this.stack.includes(t.name)) throw new ResolveError([...this.stack, t.name]);
		const r = this.find(t);
		if (!r) throw new ResolveError([...this.stack, `${t}?`]);
		const home = r.life === Life.Singleton ? r.owner : this;
		if (r.life !== Life.Transient && home.cache.has(t)) return home.cache.get(t) as T;
		this.stack.push(t.name);
		try {
			const v = r.make(this);
			if (r.life !== Life.Transient) home.cache.set(t, v);
			return v as T;
		} finally {
			this.stack.pop();
		}
	}
	scope(): Container {
		return new Container(this);
	}
}
interface Logger {
	lines: string[];
	log(m: string): void;
}
class Repo {
	static made = 0;
	readonly id = ++Repo.made;
	constructor(readonly log: Logger) {
		log.log(`repo ${this.id}`);
	}
	save(x: object): string {
		const s = JSON.stringify(x);
		this.log.log(s);
		return s;
	}
}
const LOG = new Token<Logger>('log'),
	REPO = new Token<Repo>('repo'),
	A = new Token<number>('a'),
	B = new Token<number>('b'),
	MISSING = new Token<string>('missing');
export function main(): void {
	const root = new Container()
		.bind(
			LOG,
			() => {
				const lines: string[] = [];
				return { lines, log: (m) => void lines.push(m) };
			},
			Life.Singleton,
		)
		.bind(REPO, (c) => new Repo(c.get(LOG)), Life.Scoped)
		.bind(A, (c) => c.get(B) + 1)
		.bind(B, (c) => c.get(A) + 1);
	const s1 = root.scope(),
		s2 = root.scope();
	console.log(
		s1.get(REPO) === s1.get(REPO),
		s1.get(REPO) === s2.get(REPO),
		s1.get(LOG) === root.get(LOG),
	);
	s2.get(REPO).save({ n: 1, when: null, tags: ['x'] });
	console.log(root.get(LOG).lines);
	for (const t of [A, MISSING] as Token<unknown>[])
		try {
			s1.get(t);
		} catch (e) {
			if (e instanceof ResolveError) console.log(e.name, e.message, e.path.length);
		}
	root.bind(B, () => 41);
	console.log(s1.get(A), Life[Life.Scoped], String(LOG), `${REPO}`, Repo.made);
}
