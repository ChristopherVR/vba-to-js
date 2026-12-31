// A store with subscribers, selectors and a list handed out to callers, who keep it.
type Listener = (items: readonly Todo[]) => void;
interface Todo {
	id: number;
	text: string;
	done: boolean;
	tags: string[];
}
class TodoStore {
	private readonly todos: Todo[] = [];
	private listeners: Listener[] = [];
	private nextId = 1;
	subscribe(l: Listener): { dispose(): void } {
		this.listeners.push(l);
		const all = this.listeners;
		return {
			dispose: () => {
				const at = all.indexOf(l);
				if (at >= 0) all.splice(at, 1);
			},
		};
	}
	add(text: string, ...tags: string[]): Todo {
		const t: Todo = { id: this.nextId++, text, done: false, tags };
		this.todos.push(t);
		this.notify();
		return t;
	}
	toggle(id: number): void {
		const t = this.todos.find((x) => x.id === id);
		if (t) {
			t.done = !t.done;
			this.notify();
		}
	}
	view(): readonly Todo[] {
		return this.todos;
	}
	private notify(): void {
		for (const l of this.listeners.slice()) l(this.todos);
	}
}
class Panel {
	rows: readonly Todo[] = [];
	renders = 0;
	constructor(readonly store: TodoStore) {
		this.rows = store.view();
		store.subscribe((r) => {
			this.renders++;
			this.rows = r;
		});
	}
	text(): string {
		return this.rows.map((r) => `${r.done ? 'x' : ' '}${r.text}[${r.tags}]`).join(';');
	}
}
export function main(): void {
	const s = new TodoStore();
	const live = s.view();
	const p = new Panel(s);
	const q = new Panel(s);
	let count = 0;
	const sub = s.subscribe((r) => {
		count += r.length;
	});
	const a = s.add('milk', 'shop', 'food');
	s.add('write');
	const tags = a.tags;
	tags.push('late');
	a.tags.sort();
	s.toggle(1);
	sub.dispose();
	sub.dispose();
	s.add('third');
	console.log(live.length, count, p.renders, p.text());
	console.log(q.text() === p.text(), p.rows === live, tags, live[0]?.tags.length);
	console.log(
		live.filter((t) => !t.done).map((t) => t.id),
		JSON.stringify(live[0]),
	);
}
