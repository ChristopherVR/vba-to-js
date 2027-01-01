// Classes as values: in registries, as keys, as arguments that say what to make or to look for.
type Ctor<T> = new (...args: any[]) => T;

abstract class Part {
	static readonly all: Part[] = [];
	constructor(readonly name: string) {
		Part.all.push(this);
	}
	abstract size(): number;
	static first<T extends Part>(kind: new (...args: never[]) => T): T | undefined {
		return Part.all.find((p): p is T => p instanceof kind);
	}
}
class Box extends Part {
	constructor(
		public width = 2,
		readonly label?: string,
	) {
		super('box');
	}
	size(): number {
		return this.width ** 2;
	}
}
class Rod extends Part {
	constructor(readonly length: number) {
		super('rod');
	}
	size(): number {
		return this.length;
	}
}
class LongRod extends Rod {}

const kinds: Record<string, Ctor<Part>> = { box: Box, rod: Rod };
const table: [string, Ctor<Part>][] = [
	['r', LongRod],
	['b', Box],
];

class Shelf {
	private readonly parts = new Map<Ctor<Part>, Part>();
	put<T extends Part>(kind: Ctor<T>, ...args: unknown[]): T {
		const part = new kind(...args);
		this.parts.set(kind, part);
		return part;
	}
	get<T extends Part>(kind: Ctor<T>): T | undefined {
		return this.parts.get(kind) as T | undefined;
	}
}

class Pool<T> {
	private readonly free: T[] = [];
	constructor(private readonly kind: { new (): T }) {}
	take(): T {
		return this.free.pop() ?? new this.kind();
	}
	give(x: T): void {
		this.free.push(x);
	}
}

function fails(run: () => unknown, kind: new (message?: string) => Error = Error): string {
	try {
		run();
	} catch (e) {
		return e instanceof kind ? `as expected: ${(e as Error).message}` : 'another error';
	}
	return 'no error';
}

export function main(): void {
	console.log(new kinds['rod']!(5).size(), new kinds['box']!().size());
	for (const [key, kind] of table) {
		const made = new kind(3);
		console.log(key, kind.name, made.size(), made instanceof Rod, kind === Box);
	}
	console.log(Part.first(Box)?.width, Part.first(LongRod)?.length, Part.all.length);
	const shelf = new Shelf();
	shelf.put(Box).width += 1;
	console.log(shelf.get(Box)!.width, shelf.get(Box)!.label === undefined, shelf.get(Rod)?.name);
	const pool = new Pool(Box);
	const box = pool.take();
	pool.give(box);
	console.log(pool.take() === box, pool.take() === box);
	const bad = (): never => {
		throw new RangeError('too far');
	};
	console.log(fails(bad, RangeError), fails(bad, TypeError), fails(bad), fails(() => 1));
}
