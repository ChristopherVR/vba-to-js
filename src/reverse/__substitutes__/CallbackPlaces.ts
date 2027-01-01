// Callbacks that change the list they are given, whatever says what it is: a rest parameter, a type
// argument, a Set or a Map of functions, a function that gives another one.
type Step = (log: string[]) => void;
type Next = (log: string[]) => void;
type Layer = (log: string[], next: Next) => void;

const each = (log: string[], ...steps: Step[]): void => {
	for (const s of steps) s(log);
};
const all = (steps: Step[]): Step =>
	steps.reduce<Step>(
		(first, then) => (log) => {
			first(log);
			then(log);
		},
		() => {},
	);
const chain = (...layers: Layer[]): Next =>
	layers.reduceRight<Next>((next, layer) => (log) => layer(log, next), () => {});

class Hub {
	private readonly steps: Step[] = [];
	on(...more: Step[]): this {
		this.steps.push(...more);
		return this;
	}
	fire(log: string[]): void {
		this.steps.forEach((s) => s(log));
	}
}

interface Task {
	name: string;
	run: (log: string[]) => void;
}

export function main(): void {
	const log: string[] = [];
	const show = (): void => console.log(log.splice(0).join(' '));
	each(log, (l) => void l.push('a'), (l) => void l.push('b'));
	show();
	all([(l) => void l.push('c'), (l) => void l.push('d')])(log);
	show();
	chain(
		(l, next) => {
			l.push('<');
			next(l);
			l.push('>');
		},
		(l) => void l.push('in'),
	)(log);
	show();
	new Hub().on((l) => void l.push('e'), (l) => void l.push('f')).fire(log);
	show();
	for (const s of new Set<Step>([(l) => void l.push('g')])) s(log);
	new Map<string, Step>([['k', (l) => void l.push('h')]]).get('k')!(log);
	show();
	const named: Step[] = ['i', 'j'].map((n) => (l) => void l.push(n));
	named.forEach((s) => s(log));
	show();
	const tasks: Record<string, Task> = {
		one: {
			name: 'one',
			run(l) {
				l.push(`${this.name}!`);
			},
		},
	};
	tasks.one!.run(log);
	show();
}
