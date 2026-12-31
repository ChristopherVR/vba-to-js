// A maze with an enum of flags, a path through it, and random numbers past 2^53.
enum Tile {
	Floor,
	Wall,
	Door = 4,
	Exit = Door << 1,
}
const enum Dir {
	N,
	E,
	S,
	W,
}
type Vec = readonly [x: number, y: number];
const DIRS: Record<Dir, Vec> = {
	[Dir.N]: [0, -1],
	[Dir.E]: [1, 0],
	[Dir.S]: [0, 1],
	[Dir.W]: [-1, 0],
};
const plus = ([a, b]: Vec, [c, d]: Vec): Vec => [a + c, b + d];
const key = (v: Vec): string => v.join(',');
class Rng {
	constructor(private s: number) {}
	next(): number {
		this.s = (this.s * 1103515245 + 12345) % 2147483648;
		return this.s / 2147483648;
	}
	int(n: number): number {
		return Math.floor(this.next() * n);
	}
	pick<T>(xs: readonly T[]): T {
		return xs[this.int(xs.length)]!;
	}
	shuffle<T>(xs: T[]): T[] {
		for (let i = xs.length - 1; i > 0; i--) {
			const j = this.int(i + 1);
			[xs[i], xs[j]] = [xs[j]!, xs[i]!];
		}
		return xs;
	}
}
class World {
	readonly tiles: Tile[][];
	constructor(rows: string[]) {
		this.tiles = rows.map((r) =>
			[...r].map((c) => ({ '#': Tile.Wall, D: Tile.Door, X: Tile.Exit })[c] ?? Tile.Floor),
		);
	}
	at([x, y]: Vec): Tile {
		return this.tiles[y]?.[x] ?? Tile.Wall;
	}
	find(t: Tile): Vec | null {
		for (const [y, row] of this.tiles.entries()) {
			const x = row.indexOf(t);
			if (x >= 0) return [x, y];
		}
		return null;
	}
	path(from: Vec, to: Vec): Vec[] | null {
		const prev = new Map<string, Vec | null>([[key(from), null]]);
		const q: Vec[] = [from];
		while (q.length) {
			const cur = q.shift()!;
			if (key(cur) === key(to)) {
				const out: Vec[] = [];
				for (let c: Vec | null = cur; c; c = prev.get(key(c)) ?? null) out.unshift(c);
				return out;
			}
			for (const d of [Dir.N, Dir.E, Dir.S, Dir.W]) {
				const n = plus(cur, DIRS[d]);
				if (this.at(n) === Tile.Wall || prev.has(key(n))) continue;
				prev.set(key(n), cur);
				q.push(n);
			}
		}
		return null;
	}
	draw(path: readonly Vec[] = []): string {
		const on = new Set(path.map(key));
		return this.tiles
			.map((r, y) =>
				r
					.map((t, x) =>
						on.has(key([x, y]))
							? '*'
							: t === Tile.Wall
								? '#'
								: t & (Tile.Door | Tile.Exit)
									? Tile[t]![0]
									: '.',
					)
					.join(''),
			)
			.join('\n');
	}
}
export function main(): void {
	const w = new World([
		'#######',
		'#..#..#',
		'#.#D#.#',
		'#.....#',
		'###.###',
		'#..X..#',
		'#######',
	]);
	const p = w.path([1, 1], w.find(Tile.Exit)!);
	console.log(p?.length, p?.map(key).join(' '));
	console.log(w.draw(p ?? []));
	console.log(w.path([1, 1], [0, 0]), w.at([99, 99]), Tile.Exit, Tile[4], w.find(Tile.Door));
	const r = new Rng(42);
	console.log(
		[r.int(10), r.int(10), r.int(10)],
		r.shuffle([1, 2, 3, 4, 5]),
		r.pick(['a', 'b', 'c']),
	);
}
