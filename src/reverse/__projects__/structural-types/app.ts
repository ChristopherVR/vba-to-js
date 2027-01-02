// Objects of classes where the types ask only for some members: TypeScript looks at what an object
// has, not at what its class is called.
import { build, Circle, Shape, type Visitor } from './shapes';

interface HasId {
	id: number;
}

class User {
	constructor(
		readonly id: number,
		public name: string,
	) {}
	greet(): string {
		return `hi ${this.name}`;
	}
}

class Repo<T extends HasId> {
	private readonly all = new Map<number, T>();
	last: HasId | null = null;
	add(x: T): this {
		this.all.set(x.id, x);
		this.last = x;
		return this;
	}
	get(id: number): T | undefined {
		return this.all.get(id);
	}
	ids(): number[] {
		return [...this.all.values()].map((x) => x.id);
	}
}

interface Task {
	name: string;
	run: (n: number) => number;
}

class Add {
	constructor(
		readonly name: string,
		private readonly by: number,
	) {}
	run(n: number): number {
		return n + this.by;
	}
}

class Bad extends Error {
	constructor(readonly code: number) {
		super(`code ${code}`);
		this.name = 'Bad';
	}
}

const area: Visitor<number> = { circle: ({ r }) => 3 * r ** 2, rect: ({ w, h }) => w * h };

class Printer implements Visitor<string> {
	circle(c: { readonly r: number }): string {
		return `circle ${c.r}`;
	}
	rect({ w, h }: { readonly w: number; readonly h: number }): string {
		return w === h ? `square ${w}` : `rect ${w}x${h}`;
	}
}

const byId = (a: HasId, b: HasId): number => a.id - b.id;
const total = (xs: readonly { id: number }[]): number => xs.reduce((t, x) => t + x.id, 0);
const label = ({ id, name = '?' }: { id: number; name?: string }): string => `${id}:${name}`;
const report = (e: { message: string; name?: string }): string => `${e.name ?? '?'}: ${e.message}`;

function rename(x: { name: string }, to: string): { name: string } {
	x.name = to;
	return x;
}

function longest<T extends { length: number }>(a: T, b: T): T {
	return a.length >= b.length ? a : b;
}

const flat = (x: { id: number; name: string }): string => JSON.stringify({ ...x, done: true });

export function main(): void {
	const [ann, bob] = [new User(7, 'ann'), new User(2, 'bob')];
	const users = new Repo<User>().add(ann).add(bob);
	console.log(users.get(2)?.greet(), users.ids(), users.last?.id, users.last === bob);
	console.log(new Repo<HasId>().add({ id: 9 }).ids());
	console.log(
		[ann, bob].sort(byId).map((u) => u.name),
		total([ann, bob]),
		total([{ id: 1 }]),
	);
	console.log(label(ann), label({ id: 3 }), [bob].map(label));
	console.log(rename(ann, 'eve') === ann, ann.greet(), rename({ name: 'a' }, 'b'));
	console.log(flat(bob), flat({ id: 1, name: 'x' }));

	const tasks: Task[] = [new Add('plus', 3), { name: 'square', run: (n) => n * n }];
	console.log(
		tasks.reduce((n, t) => t.run(n), 2),
		tasks.map((t) => t.name),
	);

	const shapes = [build(['circle', 1]), build(['rect', 2, 3]), build(['rect', 2])];
	console.log(
		shapes.map((s) => s.accept(new Printer())),
		shapes.map((s) => s.accept(area)),
	);
	console.log(Shape.made, shapes[0] instanceof Circle);

	console.log(report({ message: 'plain' }), report(new Error('boom')), report(new Bad(4)));
	console.log(longest('abc', 'de'), longest([1], [2, 3]));
}
