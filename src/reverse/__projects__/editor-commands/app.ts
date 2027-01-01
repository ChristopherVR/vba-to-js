// State machine, observers with a proxy-free store, and undo via commands.
type State = 'idle' | 'busy' | 'done';
type Ev = 'start' | 'finish' | 'reset';
const TABLE = {
	idle: { start: 'busy' },
	busy: { finish: 'done', reset: 'idle' },
	done: { reset: 'idle' },
} as const satisfies Record<State, Partial<Record<Ev, State>>>;
class Machine {
	state: State = 'idle';
	readonly history: State[] = [];
	private hooks: Partial<Record<State, () => void>> = {};
	onEnter(s: State, f: () => void) {
		this.hooks[s] = f;
		return this;
	}
	send(e: Ev): boolean {
		const to = (TABLE[this.state] as Partial<Record<Ev, State>>)[e];
		if (!to) return false;
		this.history.push(this.state);
		this.state = to;
		this.hooks[to]?.();
		return true;
	}
}
interface Command {
	readonly label: string;
	run(): void;
	undo?(): void;
}
class Doc {
	lines: string[] = [];
	private done: Command[] = [];
	private undone: Command[] = [];
	exec(c: Command) {
		c.run();
		this.done.push(c);
		this.undone.length = 0;
	}
	undo(): string | undefined {
		const c = this.done.pop();
		if (!c?.undo) return undefined;
		c.undo();
		this.undone.push(c);
		return c.label;
	}
	redo() {
		const c = this.undone.pop();
		if (c) {
			c.run();
			this.done.push(c);
		}
		return !!c;
	}
	insert(at: number, text: string): Command {
		return {
			label: `insert ${text}`,
			run: () => {
				this.lines.splice(at, 0, text);
			},
			undo: () => {
				this.lines.splice(at, 1);
			},
		};
	}
	replace(at: number, text: string): Command {
		const before = this.lines[at] ?? '';
		const doc = this;
		return {
			label: 'replace',
			run() {
				doc.lines[at] = text;
			},
			undo() {
				doc.lines[at] = before;
			},
		};
	}
}
export function main(): void {
	let n = 0;
	const m = new Machine()
		.onEnter('busy', () => n++)
		.onEnter('idle', () => {
			n += 10;
		});
	console.log(
		(['finish', 'start', 'finish', 'reset', 'start'] as Ev[]).map((e) => m.send(e)),
		m.state,
		m.history,
		n,
	);
	const d = new Doc();
	d.exec(d.insert(0, 'a'));
	d.exec(d.insert(1, 'b'));
	d.exec(d.replace(0, 'A'));
	console.log(d.lines, d.undo(), d.lines);
	console.log(d.undo(), d.lines.join(), d.redo(), d.redo(), d.redo(), d.lines);
	d.exec({ label: 'x', run: () => d.lines.reverse() });
	console.log(d.undo(), d.lines);
}
