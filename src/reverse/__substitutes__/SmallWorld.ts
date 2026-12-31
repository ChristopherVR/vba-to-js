// A small ECS and a tokenizer that pass their lists through generics, defaults and optional chains.
type Sys = (w: World, dt: number) => void;
class World {
	readonly systems: Sys[] = [];
	private readonly parts = new Map<string, unknown[]>();
	readonly dead: number[] = [];
	part<T>(name: string): T[] {
		let p = this.parts.get(name) as T[] | undefined;
		if (!p) {
			p = [];
			this.parts.set(name, p);
		}
		return p;
	}
	step(dt: number): void {
		for (const s of this.systems) s(this, dt);
	}
}
interface Pos {
	x: number;
	vx: number;
}
const pushAll = <T>(into: T[], more: readonly T[] = []): T[] => {
	for (const m of more) into.push(m);
	return into;
};
function lex(src: string, out: string[] = []): string[] {
	for (const m of src.matchAll(/\d+|[-+*/()]/g)) out.push(m[0]);
	return out;
}
function parse(t: string[]): number {
	const atom = (): number => {
		const x = t.shift();
		if (x === '(') {
			const v = sum();
			t.shift();
			return v;
		}
		return Number(x);
	};
	const product = (): number => {
		let v = atom();
		while (t[0] === '*' || t[0] === '/') v = t.shift() === '*' ? v * atom() : v / atom();
		return v;
	};
	const sum = (): number => {
		let v = product();
		while (t[0] === '+' || t[0] === '-') v = t.shift() === '+' ? v + product() : v - product();
		return v;
	};
	return sum();
}
export function main(): void {
	const w = new World();
	const pos = w.part<Pos>('pos');
	pushAll(pos, [
		{ x: 0, vx: 1 },
		{ x: 5, vx: -2 },
	]);
	w.systems.push(
		(world, dt) => {
			for (const p of world.part<Pos>('pos')) p.x += p.vx * dt;
		},
		(world) => {
			world.part<Pos>('pos').forEach((p, i) => {
				if (p.x < 0) world.dead.push(i);
			});
		},
	);
	w.step(1);
	w.step(2);
	console.log(pos, w.dead, w.part('pos').length, w.part('none').length);
	const names = w.part<string>('names');
	names.push('n1');
	w.part<string>('names').push('n2');
	console.log(names, names === w.part('names'));
	const shared: string[] = ['seed'];
	const same = lex('2*(3+4)', shared);
	console.log(shared.length, same === shared, parse(lex('2*(3+4)-10/5')));
	const maybe: { list?: number[] } = {};
	maybe.list?.push(1);
	const l = (maybe.list ??= []);
	l.push(5);
	maybe.list.push(6);
	console.log(maybe, l.length);
}
