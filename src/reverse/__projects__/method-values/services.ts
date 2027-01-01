interface Logger {
	log(m: string): void;
	child(p: string): Logger;
}
interface Clock {
	now(): number;
}
interface Deps {
	logger: Logger;
	clock: Clock;
	save(k: string, v: number): boolean;
	find(k: string): number | undefined;
}
const makeLogger = (out: string[], p = ''): Logger => ({
	log: (m) => {
		out.push(p + m);
	},
	child: (q) => makeLogger(out, p + q + ':'),
});
const createService = ({ logger: { log }, clock, save, find }: Deps) => {
	const { now } = clock;
	return {
		touch(k: string) {
			const t = now();
			const ok = save(k, (find(k) ?? 0) + t);
			log(`${k} ${ok} @${t}`);
			return find(k);
		},
	};
};
export function services(): void {
	const out: string[] = [];
	const db = new Map<string, number>();
	let t = 100;
	const logger = makeLogger(out);
	const svc = createService({
		logger: logger.child('svc'),
		clock: { now: () => t++ },
		save(k, v) {
			db.set(k, v);
			return db.size > 1;
		},
		find: (k) => db.get(k),
	});
	const { touch } = svc;
	console.log(touch('a'), touch('b'), ['a', 'c'].map(touch).join());
	console.log(out.join('|'));
}
