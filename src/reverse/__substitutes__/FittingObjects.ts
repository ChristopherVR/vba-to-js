// Objects taken for an interface that their class does not name.
interface Logger {
	log(m: string): void;
	size?: number;
}
interface Priced {
	price(): number;
}
const lines: string[] = [];
class Report {
	constructor(readonly logger: Logger) {
		logger.log('report');
	}
	size(): string {
		return String(this.logger.size);
	}
}
class Plain {
	log(m: string): void {
		lines.push(`plain ${m}`);
	}
}
class Counting {
	size = 0;
	last = '';
	log(m: string): void {
		this.size++;
		this.last = m;
	}
}
class Apple {
	price(): number {
		return 2;
	}
}
class Pear {
	price(): number {
		return 3;
	}
}
const total = (xs: readonly Priced[]): number => xs.reduce((sum, x) => sum + x.price(), 0);
class Registry {
	private readonly makers = new Map<string, () => unknown>();
	bind<T>(key: string, make: () => T): this {
		this.makers.set(key, make);
		return this;
	}
	get<T>(key: string): T {
		const make = this.makers.get(key);
		if (!make) throw new Error(`no ${key}`);
		return make() as T;
	}
}
const makeLogger = () => ({ log: (m: string) => void lines.push(`made ${m}`) });
interface Top {
	n: number;
}
class Heap<T> {
	private readonly all: T[] = [];
	push(x: T): void {
		this.all.push(x);
	}
	pop(): T | undefined {
		return this.all.pop();
	}
}
export function main(): void {
	new Report(new Plain());
	const counting = new Counting();
	const r = new Report(counting);
	console.log(r.size(), counting.last, r.logger === counting);
	const own = { log: (m: string) => void lines.push(`own ${m}`) };
	console.log(new Report(own).size());
	new Report(makeLogger());
	const registry = new Registry().bind('log', makeLogger).bind('plain', () => new Plain());
	new Report(registry.get<Logger>('log'));
	const plain: Logger = registry.get('plain');
	plain.log('again');
	console.log(lines);
	console.log(total([new Apple(), new Pear(), { price: () => 5 }]));
	const heap = new Heap<Top>();
	heap.push({ n: 1 });
	let top: Top | undefined;
	while ((top = heap.pop())) console.log(top.n);
	top = heap.pop();
	console.log(top === undefined, top);
}
