// An entity system: components by class, systems in order, a world that steps.
type Ctor<T> = new (...args: any[]) => T;
class Position {
	constructor(
		public x = 0,
		public y = 0,
	) {}
}
class Velocity {
	constructor(
		public dx = 0,
		public dy = 0,
	) {}
}
class Health {
	constructor(public hp: number) {}
	get dead(): boolean {
		return this.hp <= 0;
	}
}
class World {
	private next = 1;
	private readonly stores = new Map<Ctor<any>, Map<number, any>>();
	private readonly systems: [string, (w: World, dt: number) => void][] = [];
	spawn(...parts: object[]): number {
		const id = this.next++;
		for (const p of parts) this.store(p.constructor as Ctor<any>).set(id, p);
		return id;
	}
	store<T>(c: Ctor<T>): Map<number, T> {
		let s = this.stores.get(c);
		if (!s) {
			s = new Map();
			this.stores.set(c, s);
		}
		return s;
	}
	add<T extends object>(id: number, c: Ctor<T>, ...a: unknown[]): T {
		const p = new c(...a);
		this.store(c).set(id, p);
		return p;
	}
	get<T>(id: number, c: Ctor<T>): T | undefined {
		return this.store(c).get(id);
	}
	remove(id: number): void {
		for (const s of this.stores.values()) s.delete(id);
	}
	*query(...cs: Ctor<any>[]): Generator<[number, ...any[]]> {
		const [first, ...rest] = cs;
		for (const [id, a] of this.store(first!)) {
			const others = rest.map((c) => this.get(id, c));
			if (others.every((o) => o !== undefined)) yield [id, a, ...others];
		}
	}
	system(name: string, f: (w: World, dt: number) => void): this {
		this.systems.push([name, f]);
		return this;
	}
	step(dt: number): void {
		for (const [, f] of this.systems) f(this, dt);
	}
}
const world = new World()
	.system('move', (w, dt) => {
		for (const [, p, v] of w.query(Position, Velocity)) {
			p.x += v.dx * dt;
			p.y += v.dy * dt;
		}
	})
	.system('reap', (w) => {
		for (const [id, h] of [...w.query(Health)]) {
			h.hp -= 1;
			if (h.dead) w.remove(id);
		}
	});
const a = world.spawn(new Position(1, 1));
world.add(a, Velocity, 2, -1);
world.add(a, Health, 3);
const b = world.spawn(new Position(), new Velocity(1), new Health(1));
export function main(): void {
	for (let i = 1; i <= 3; i++) {
		world.step(0.5);
		console.log(
			i,
			world.get(a, Position)?.x,
			world.get(b, Position)?.x ?? 'gone',
			[...world.query(Position)].map(([id]) => id),
		);
	}
	console.log(world.get(a, Health));
}
