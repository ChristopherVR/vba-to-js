// Models of an abstract class, found by an object of values and functions.
abstract class Model {
	static readonly table: string = '';
	private static seq = 0;
	readonly id: number;
	constructor(id?: number) {
		this.id = id ?? ++Model.seq;
	}
	abstract toRow(): Record<string, unknown>;
}
class User extends Model {
	static override readonly table = 'users';
	constructor(
		public name: string,
		public age: number | null = null,
		id?: number,
	) {
		super(id);
	}
	toRow() {
		return { id: this.id, name: this.name, age: this.age };
	}
}
class Post extends Model {
	static override readonly table = 'posts';
	constructor(
		public title: string,
		public userId: number,
		public tags: string[] = [],
		id?: number,
	) {
		super(id);
	}
	toRow() {
		return { id: this.id, title: this.title, userId: this.userId, tags: this.tags.join('|') };
	}
}
type Where<T> = { [K in keyof T]?: T[K] | ((v: T[K]) => boolean) };
class Query<T extends Model> {
	private conds: Where<T>[] = [];
	private max = Infinity;
	private key: keyof T | null = null;
	private down = false;
	constructor(private readonly src: () => Iterable<T>) {}
	where(w: Where<T>): this {
		this.conds.push(w);
		return this;
	}
	order(k: keyof T, dir: 'asc' | 'desc' = 'asc'): this {
		this.key = k;
		this.down = dir === 'desc';
		return this;
	}
	limit(n: number): this {
		this.max = n;
		return this;
	}
	all(): T[] {
		const ok = (r: T): boolean =>
			this.conds.every((c) =>
				(Object.keys(c) as (keyof T)[]).every((k) => {
					const w = c[k];
					return typeof w === 'function' ? (w as (v: unknown) => boolean)(r[k]) : r[k] === w;
				}),
			);
		const out = [...this.src()].filter(ok);
		const { key } = this;
		if (key !== null)
			out.sort((a, b) => {
				const [x, y] = [a[key], b[key]];
				return (x < y ? -1 : x > y ? 1 : 0) * (this.down ? -1 : 1);
			});
		return out.slice(0, this.max === Infinity ? undefined : this.max);
	}
	first(): T | null {
		return this.limit(1).all()[0] ?? null;
	}
	count(): number {
		return this.all().length;
	}
}
class Db {
	private readonly maps = new Map<string, Map<number, Model>>();
	save<T extends Model>(table: string, m: T): T {
		let t = this.maps.get(table);
		if (!t) this.maps.set(table, (t = new Map()));
		t.set(m.id, m);
		return m;
	}
	from<T extends Model>(table: string): Query<T> {
		return new Query<T>(() => (this.maps.get(table)?.values() ?? []) as Iterable<T>);
	}
	remove(table: string, id: number): boolean {
		return this.maps.get(table)?.delete(id) ?? false;
	}
}
export function main(): void {
	const db = new Db();
	const ann = db.save(User.table, new User('ann', 31));
	const bob = db.save(User.table, new User('bob'));
	db.save(User.table, new User('cid', 25, 10));
	for (const [t, u, g] of [
		['one', ann, ['a', 'b']],
		['two', bob, []],
		['three', ann, ['b']],
	] as [string, User, string[]][])
		db.save(Post.table, new Post(t, u.id, g));
	const users = () => db.from<User>('users');
	const posts = () => db.from<Post>(Post.table);
	console.log(
		users().count(),
		users().where({ name: 'bob' }).first()?.toRow(),
		users().where({ age: null }).count(),
		users()
			.where({ age: (a) => a !== null && a > 26 })
			.first()?.name,
	);
	console.log(
		posts()
			.order('title', 'desc')
			.all()
			.map((p) => p.title)
			.join(),
		posts()
			.order('id')
			.limit(2)
			.all()
			.map((p) => p.id),
	);
	console.log(
		posts()
			.where({ userId: ann.id })
			.where({ tags: (t) => t.includes('b') })
			.count(),
		posts().where({ title: 'none' }).first(),
	);
	ann.name = 'Anna';
	console.log(
		users().where({ name: 'Anna' }).first() === ann,
		db.remove('users', 10),
		db.remove('users', 10),
		db.remove('x', 1),
		users().count(),
	);
	console.log(posts().first()!.toRow(), new User('z').id);
}
