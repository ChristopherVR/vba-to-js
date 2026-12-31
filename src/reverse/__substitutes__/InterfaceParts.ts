// Optional members of interfaces, interfaces that extend others, and objects in place of classes.
interface Clock {
	now(): number;
}
interface Log {
	write(s: string): void;
	lines?: string[];
}
class Fake implements Clock {
	constructor(private t = 1) {}
	now(): number {
		return ++this.t;
	}
}
class Deps {
	clock: Clock = { now: () => 1 };
	logs: Log[];
	constructor(
		readonly on: { clock: Clock; log?: Log },
		extra: Log,
	) {
		this.logs = [extra, { write: (s) => console.log('second', s) }];
	}
	use(c: Clock): this {
		this.clock = c;
		return this;
	}
	at(): number {
		return this.clock.now() + this.on.clock.now();
	}
	say(s: string): void {
		for (const l of this.logs) l.write(s);
		this.on.log?.write(s);
	}
}
const read = (c: Clock) => c.now();
let base = 100;
export function main(): void {
	optional();
	inherited();
	const d = new Deps(
		{ clock: new Fake() },
		{
			write(s) {
				console.log('first', s);
			},
		},
	);
	console.log(d.at(), d.at());
	d.say('x');
	const e = new Deps(
		{ clock: { now: () => base++ }, log: { write: (s: string) => console.log('log', s) } },
		{ write: () => {} },
	);
	console.log(e.at(), e.use(new Fake(5)).at(), e.use({ now: () => 7 }).at());
	e.say('y');
	const all: Clock[] = [new Fake(), { now: () => 3 }];
	console.log(
		all.map((c) => c.now()),
		read({ now: () => 4 }),
		read(new Fake(8)),
	);
	const pick = (b: boolean): Clock => (b ? new Fake(20) : { now: () => -1 });
	console.log(pick(true).now(), pick(false).now());
}

interface Sink {
	write(s: string): void;
	close?(): void;
	size?(): number;
	level?: number;
}
class Plain implements Sink {
	write(s: string): void {
		console.log(s);
	}
}
class Closing implements Sink {
	write(s: string): void {
		console.log(s);
	}
	close(): void {
		console.log('closed');
	}
	size(): number {
		return 4;
	}
}
export function optional(): void {
	for (const l of [new Plain(), new Closing()] as Sink[]) {
		l.write('a');
		l.close?.();
		if (l.close) console.log('can close');
		console.log(l.size?.() ?? 'no size', typeof l.close === 'function', l.size === undefined, l);
	}
	const m: Sink = new Plain();
	m.close?.();
	console.log(m.size?.(), !m.close, m.level ?? 3);
	m.level = 5;
	console.log(m.level);
}
interface Base {
	id?: string;
	close?(): void;
	name: string;
}
interface Mid extends Base {
	depth(): number;
}
interface NamedLog extends Mid {
	write(s: string): void;
}
class Named implements NamedLog {
	name = 'n';
	depth(): number {
		return 2;
	}
	write(s: string): void {
		console.log(s);
	}
}
const nm = (b: Base): string => b.name;
function dp(m: Mid): number {
	return m.depth();
}
export function inherited(): void {
	const l: NamedLog = new Named();
	l.write(l.name);
	console.log(l.id);
	l.close?.();
	console.log(nm(l), dp(l), l);
	const k: NamedLog = { name: 'k', depth: () => 3, write: () => {} };
	console.log(dp(k), nm(k));
}
