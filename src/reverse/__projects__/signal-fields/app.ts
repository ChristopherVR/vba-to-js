// Values that tell others when they change, and form fields checked by rules.
type Listener<T> = (next: T, previous: T) => void;
class Signal<T> {
	private readonly listeners = new Set<Listener<T>>();
	constructor(
		private current: T,
		private readonly same: (a: T, b: T) => boolean = Object.is,
	) {}
	get value(): T {
		return this.current;
	}
	set value(next: T) {
		const previous = this.current;
		if (this.same(previous, next)) return;
		this.current = next;
		for (const l of [...this.listeners]) l(next, previous);
	}
	subscribe(l: Listener<T>): () => void {
		this.listeners.add(l);
		return () => void this.listeners.delete(l);
	}
	map<U>(f: (v: T) => U): Signal<U> {
		const out = new Signal(f(this.current));
		this.subscribe((v) => {
			out.value = f(v);
		});
		return out;
	}
	static combine<A, B, C>(a: Signal<A>, b: Signal<B>, f: (a: A, b: B) => C): Signal<C> {
		const out = new Signal(f(a.value, b.value));
		const update = (): void => {
			out.value = f(a.value, b.value);
		};
		a.subscribe(update);
		b.subscribe(update);
		return out;
	}
}
abstract class Field<T> {
	readonly errors: string[] = [];
	constructor(
		readonly name: string,
		readonly input: Signal<T>,
	) {
		input.subscribe(() => this.check());
	}
	protected abstract rules(): [(v: T) => boolean, string][];
	check(): boolean {
		this.errors.length = 0;
		for (const [ok, text] of this.rules())
			if (!ok(this.input.value)) this.errors.push(`${this.name} ${text}`);
		return this.errors.length === 0;
	}
}
class TextField extends Field<string> {
	constructor(
		name: string,
		private readonly max = 5,
	) {
		super(name, new Signal(''));
	}
	protected rules(): [(v: string) => boolean, string][] {
		return [
			[(v) => v.length > 0, 'is required'],
			[(v) => v.length <= this.max, `is longer than ${this.max}`],
		];
	}
}
class NumberField extends Field<number | undefined> {
	constructor(name: string) {
		super(name, new Signal<number | undefined>(undefined));
	}
	protected rules(): [(v: number | undefined) => boolean, string][] {
		return [[(v) => v !== undefined && Number.isInteger(v), 'must be whole']];
	}
}
export function main(): void {
	const price = new Signal(10);
	const count = new Signal(2);
	const total = Signal.combine(price, count, (p, c) => p * c);
	const label = total.map((t) => `total ${t}`);
	const stop = label.subscribe((n, p) => console.log(`${p} -> ${n}`));
	price.value = 12;
	count.value = 2;
	count.value = 3;
	stop();
	price.value = 1;
	console.log(label.value);
	const fields: Field<any>[] = [
		new TextField('name'),
		new NumberField('age'),
		new TextField('code', 2),
	];
	for (const f of fields) console.log(f.name, f.check(), f.errors);
	fields[0]!.input.value = 'Bob';
	fields[1]!.input.value = 4.5;
	fields[2]!.input.value = 'abc';
	console.log(fields.flatMap((f) => f.errors));
	fields[1]!.input.value = 4;
	console.log(fields.map((f) => f.errors.length));
}
