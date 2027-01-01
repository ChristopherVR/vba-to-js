// A text adventure: rooms, commands and an undo of moves.
type Dir = 'n' | 's' | 'e' | 'w';
interface Room {
	name: string;
	exits: Partial<Record<Dir, string>>;
	items: string[];
}
const OPP: Record<Dir, Dir> = { n: 's', s: 'n', e: 'w', w: 'e' };
class World {
	readonly rooms: Record<string, Room> = {};
	link(a: string, d: Dir, b: string): this {
		for (const [x, y, k] of [
			[a, b, d],
			[b, a, OPP[d]],
		] as const) {
			const r = (this.rooms[x] ??= { name: x, exits: {}, items: [] });
			r.exits[k] = y;
		}
		return this;
	}
}
class Game {
	private bag: string[] = [];
	private trail: Dir[] = [];
	constructor(
		private readonly w: World,
		private here: string,
	) {}
	private get room(): Room {
		return this.w.rooms[this.here]!;
	}
	private readonly verbs: Record<string, (arg?: string) => string> = {
		go: (d) => {
			const to = this.room.exits[d as Dir];
			if (!to) return 'no way ' + d;
			this.here = to;
			this.trail.push(d as Dir);
			return this.look();
		},
		take: (i) => {
			const at = this.room.items.indexOf(i ?? '');
			if (at < 0) return 'no ' + i;
			this.bag.push(...this.room.items.splice(at, 1));
			return 'taken';
		},
		drop: (i) => {
			if (!i || !this.bag.includes(i)) return 'not held';
			this.bag = this.bag.filter((x) => x !== i);
			this.room.items.push(i);
			return 'dropped';
		},
		back: () => {
			const d = this.trail.pop();
			return d ? ((this.here = this.room.exits[OPP[d]]!), this.look()) : 'nowhere';
		},
		bag: () => this.bag.join(',') || 'empty',
	};
	look() {
		const { name, items, exits } = this.room;
		return (
			name +
			(items.length ? ' [' + items.join() + ']' : '') +
			' ' +
			Object.keys(exits).sort().join('')
		);
	}
	run(line: string) {
		const [v = '', ...a] = line.trim().toLowerCase().split(/\s+/);
		return this.verbs[v]?.(a.join(' ') || undefined) ?? 'what?';
	}
}
export function main(): void {
	const w = new World().link('hall', 'n', 'attic').link('hall', 'e', 'yard');
	w.rooms.attic!.items.push('lamp', 'old key');
	const g = new Game(w, 'hall');
	for (const c of [
		'look',
		'go n',
		'take old key',
		'TAKE  sword',
		'go n',
		'back',
		'drop old key',
		'go e',
		'drop lamp',
		'back',
		'back',
		'bag',
	])
		console.log(c, '->', g.run(c));
	console.log(w.rooms.hall);
}
