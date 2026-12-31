// Commands whose arrows use the object around them, and queries.
enum Status {
	Todo = 'todo',
	Doing = 'doing',
	Done = 'done',
}
interface Task {
	id: number;
	title: string;
	status: Status;
	points: number;
	owner?: string;
	due?: Date;
}
interface Command {
	do(): void;
	undo(): void;
}
class Board {
	tasks: Task[] = [];
	private next = 1;
	private done: Command[] = [];
	private undone: Command[] = [];
	private exec(c: Command) {
		c.do();
		this.done.push(c);
		this.undone.length = 0;
	}
	add(title: string, points = 1, extra: Partial<Task> = {}): Task {
		const t: Task = { id: this.next++, title, points, status: Status.Todo, ...extra };
		this.exec({
			do: () => {
				this.tasks.push(t);
			},
			undo: () => {
				this.tasks.splice(this.tasks.indexOf(t), 1);
			},
		});
		return t;
	}
	move(id: number, to: Status) {
		const t = this.tasks.find((x) => x.id === id);
		if (!t) throw new RangeError(`no task ${id}`);
		const from = t.status;
		this.exec({
			do() {
				t.status = to;
			},
			undo() {
				t.status = from;
			},
		});
	}
	undo(): boolean {
		const c = this.done.pop();
		if (!c) return false;
		c.undo();
		this.undone.push(c);
		return true;
	}
	redo(): boolean {
		const c = this.undone.pop();
		if (!c) return false;
		c.do();
		this.done.push(c);
		return true;
	}
}
class Query<T> {
	private constructor(private readonly items: readonly T[]) {}
	static from<U>(xs: readonly U[]) {
		return new Query<U>(xs);
	}
	where(p: (t: T) => boolean) {
		return new Query(this.items.filter(p));
	}
	orderBy<K extends string | number>(key: (t: T) => K, desc = false) {
		return new Query(
			[...this.items].sort((a, b) => {
				const x = key(a),
					y = key(b);
				return (x < y ? -1 : x > y ? 1 : 0) * (desc ? -1 : 1);
			}),
		);
	}
	select<R>(f: (t: T) => R): R[] {
		return this.items.map(f);
	}
	sum(f: (t: T) => number) {
		return this.items.reduce((s, t) => s + f(t), 0);
	}
}
export function main(): void {
	const b = new Board();
	b.add('write', 3, { owner: 'ann' });
	b.add('test', 2);
	const r = b.add('release', 5, { owner: 'bob', due: new Date(2024, 4, 6) });
	b.move(1, Status.Done);
	b.move(2, Status.Doing);
	try {
		b.move(9, Status.Done);
	} catch (e) {
		console.log(e instanceof RangeError, (e as Error).message);
	}
	const q = () =>
		Query.from(b.tasks)
			.orderBy((t) => t.points, true)
			.select((t) => `${t.id}:${t.title}:${t.status}`)
			.join(' ');
	console.log(q());
	b.undo();
	b.undo();
	console.log(q());
	b.redo();
	console.log(q());
	b.undo();
	b.undo();
	console.log(q(), b.redo(), b.redo(), b.redo(), b.redo());
	console.log(
		Query.from(b.tasks)
			.where((t) => t.owner !== undefined)
			.sum((t) => t.points),
		r.due?.getMonth(),
		b.tasks[1]?.due?.getFullYear() ?? 'no date',
	);
	const counts = Object.fromEntries(
		Object.values(Status).map((s) => [s, b.tasks.filter((t) => t.status === s).length]),
	);
	console.log(counts);
}
