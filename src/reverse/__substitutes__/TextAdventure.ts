// Rooms, a bag and commands: handlers by name, with parts that may not be there.
type RoomId = 'hall' | 'cellar' | 'garden';
interface Room {
	name: string;
	exits: Partial<Record<'n' | 's' | 'd' | 'u', RoomId>>;
	items: Set<string>;
	dark?: boolean;
}
interface State {
	at: RoomId;
	bag: string[];
	moves: number;
	lit: boolean;
}
type Handler = (arg: string | undefined, s: State) => string | string[];
const rooms: Record<RoomId, Room> = {
	hall: { name: 'Hall', exits: { n: 'garden', d: 'cellar' }, items: new Set(['lamp', 'coin']) },
	cellar: { name: 'Cellar', exits: { u: 'hall' }, items: new Set(['wine']), dark: true },
	garden: { name: 'Garden', exits: { s: 'hall' }, items: new Set() },
};
const look = (s: State): string[] => {
	const r = rooms[s.at];
	if (r.dark && !s.lit) return ['It is dark.'];
	return [
		r.name,
		...(r.items.size ? [`Items: ${[...r.items].sort().join(', ')}`] : []),
		`Exits: ${Object.keys(r.exits).join(' ') || 'none'}`,
	];
};
const verbs: Record<string, Handler> = {
	look: (_, s) => look(s),
	go: (d, s) => {
		const to = rooms[s.at].exits[d as 'n'];
		if (!to) return `No way ${d ?? '?'}`;
		s.at = to;
		s.moves++;
		return look(s);
	},
	take: (x, s) => {
		const { items, dark } = rooms[s.at];
		if (!x || (dark && !s.lit) || !items.delete(x)) return `No ${x ?? 'thing'} here`;
		s.bag.push(x);
		return `Taken: ${x}`;
	},
	drop: (x, s) => {
		const i = s.bag.indexOf(x ?? '');
		if (i < 0) return 'You have no such thing';
		rooms[s.at].items.add(s.bag.splice(i, 1)[0]!);
		return 'Dropped';
	},
	light(x, s) {
		if (x !== 'lamp' || !s.bag.includes('lamp')) return 'Light what?';
		s.lit = !s.lit;
		return `The lamp is ${s.lit ? 'on' : 'off'}`;
	},
	bag: (_, { bag }) => (bag.length ? bag.map((b, i) => `${i + 1}. ${b}`) : 'Empty'),
};
const alias: { [k: string]: string } = { l: 'look', i: 'bag', get: 'take' };
function play(lines: string[]): State {
	const s: State = { at: 'hall', bag: [], moves: 0, lit: false };
	for (const line of lines) {
		const [v = '', a] = line.toLowerCase().split(/\s+/);
		const h = verbs[alias[v] ?? v];
		const out = h ? h(a, s) : `What is "${v}"?`;
		console.log(`> ${line}`);
		for (const t of Array.isArray(out) ? out : [out]) console.log(`  ${t}`);
	}
	return s;
}
export function main(): void {
	const s = play([
		'look',
		'i',
		'get lamp',
		'Go d',
		'take wine',
		'light lamp',
		'l',
		'take wine',
		'take',
		'go w',
		'go',
		'go u',
		'drop coin',
		'drop wine',
		'l',
		'i',
		'dance',
	]);
	console.log(s.at, s.moves, s.bag, s.lit, rooms.hall.items.has('wine'), rooms.cellar.items.size);
}
