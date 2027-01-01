import { counter, reset, type Counter } from './counters';

interface Plugin {
	name: string;
	active: boolean;
	run(x: number): number;
}

interface Options {
	level: number;
	log(text: string): void;
}

const plugins: readonly Plugin[] = [
	{ name: 'double', active: true, run: (x) => x * 2 },
	{ name: 'next', active: false, run: (x) => x + 1 },
];

const DEFAULTS: Options = { level: 1, log: (text) => console.log(`default ${text}`) };

function start(options: Partial<Options> = {}): void {
	const all: Options = { ...DEFAULTS, ...options };
	all.log(`level ${all.level}`);
}

interface Server {
	host: string;
	port: number;
	url(): string;
}

const server = (given: { host?: string; port?: number }): Server => ({
	host: 'local',
	port: 80,
	...given,
	url() {
		return `${this.host}:${this.port}`;
	},
});

const traced = (p: Plugin, log: string[]): Plugin => ({
	...p,
	run(x) {
		log.push(p.name);
		return p.run(x);
	},
});

class Logger {
	private readonly options: Options;
	constructor(options?: Partial<Options>) {
		this.options = { level: 0, log: (text) => console.log(`logger ${text}`), ...options };
	}
	say(text: string): void {
		this.options.log(`${text} at ${this.options.level}`);
	}
}

export function main(): void {
	const first = counter('a', 1);
	const later: Counter = first.inc().inc(5);
	console.log(first.show(), later.show(), later.renamed('b').inc().show(), reset(later).show());
	const history = [first, later].map((c) => ({ ...c, n: c.n * 10 }));
	console.log(history.map((c) => c.inc().show()).join());

	const all = plugins.map((p) => ({ ...p, active: true }));
	console.log(all.map((p) => `${p.name} ${p.active} ${p.run(5)}`).join(), plugins[1]?.active);

	const log: string[] = [];
	const watched = plugins.map((p) => traced(p, log));
	console.log(watched.map((p) => p.run(7)).join(), log.join(), watched[0]?.active);
	console.log(server({}).url(), server({ port: 1 }).url(), server({ host: 'h', port: 2 }).url());

	start();
	start({ level: 3 });
	start({ log: (text) => console.log(`given ${text}`) });
	new Logger().say('x');
	new Logger({ level: 2 }).say('y');
	new Logger({
		log(text) {
			console.log(`own ${text}`);
		},
	}).say('z');
}
