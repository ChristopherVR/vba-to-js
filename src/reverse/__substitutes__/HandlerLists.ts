// Callbacks that change a list they are given, where only the place they stand in says its type.
type Step = (log: string[]) => void;
type Fill<T> = (to: T[], n: number) => void;
interface Rule {
	readonly name: string;
	run(log: string[]): void;
}
interface Ctx {
	out: string[];
	n: number;
}
type Middle = (ctx: Ctx, next: () => void) => void;

const steps: Record<string, Step> = {
	first: (log) => {
		log.push('first');
	},
	last(log) {
		log.unshift('last');
	},
};
const byName = new Map<string, Step>([
	['cut', (log) => void log.shift()],
	['add', (log) => void log.push('added')],
]);
const rules: Rule[] = [
	{ name: 'a', run: (log) => log.push('rule a') },
	{
		name: 'b',
		run(log) {
			log.reverse();
		},
	},
];
const numbers: Fill<number> = (to, n) => {
	for (let i = 0; i < n; i++) to.push(i * i);
	if (to.length > 3) to.length = 3;
};
class Hooks {
	onDone: Step = (log) => log.push('done');
	private readonly all: Record<string, Fill<string>[]> = {};
	on(name: string, h: Fill<string>): this {
		(this.all[name] ??= []).push(h);
		return this;
	}
	emit(name: string, log: string[]): void {
		this.all[name]?.forEach((h, i) => h(log, i));
	}
}
function through(all: Middle[], ctx: Ctx): Ctx {
	const go = (i: number): void => all[i]?.(ctx, () => go(i + 1));
	go(0);
	return ctx;
}

export function main(): void {
	const log: string[] = [];
	for (const name of ['first', 'last']) steps[name]!(log);
	console.log(log);
	byName.get('add')!(log);
	byName.get('cut')!(log);
	for (const r of rules) r.run(log);
	console.log(log);
	const squares = [9];
	numbers(squares, 4);
	console.log(squares);
	const hooks = new Hooks()
		.on('go', (to, n) => to.push(`go ${n}`))
		.on('go', (to) => {
			to[0] = to[0]!.toUpperCase();
		});
	hooks.emit('go', log);
	hooks.emit('none', log);
	hooks.onDone(log);
	hooks.onDone = (to) => to.splice(1, 1);
	hooks.onDone(log);
	console.log(log);
	console.log(
		through(
			[
				(c, next) => {
					c.out.push('in');
					next();
					c.out.push('out');
				},
				({ out }, next) => {
					out.push('mid');
					next();
				},
				(c) => {
					c.n++;
				},
			],
			{ out: [], n: 0 },
		),
	);
}
