// Variables, fields and parameters that may be null, compared, switched on and stored again.
type Mode = 'edit' | 'view' | null;
interface Row {
	id: number;
	score: number | null;
	note?: string | null;
	flag: boolean | null;
}
class Box {
	mode: Mode = null;
	size: number | null = null;
	last: string | undefined;
	constructor(public name: string | null = null) {}
	is(m: Mode): boolean {
		return this.mode === m;
	}
}
function kind(x: number | null): string {
	switch (x) {
		case 1:
			return 'one';
		case null:
			return 'null';
		default:
			return 'other';
	}
}
function label(m: Mode): string {
	switch (m) {
		case 'edit':
			return 'E';
		case 'view':
			return 'V';
		default:
			return '-';
	}
}
const pick = (n: number): string | null => (n > 1 ? 'big' : null);
export function main(): void {
	let mode: Mode = null;
	console.log(mode === 'edit', mode !== 'edit', 'view' === mode);
	mode = 'edit';
	console.log(mode === 'edit', (mode as Mode) === 'view');
	mode = null;
	console.log(mode, mode === null, mode == undefined);
	const b = new Box();
	console.log(
		b.mode === 'edit',
		b.size === 3,
		b.size !== 3,
		b.name === 'x',
		b.last === 'q',
		b.is(null),
		b.is('edit'),
	);
	b.mode = 'view';
	b.size = 3;
	console.log(b.mode === 'view', b.size === 3, b.is('view'));
	b.mode = null;
	b.size = null;
	console.log(b.mode === 'view', b.size === 3);
	const rows: Row[] = [
		{ id: 1, score: 5, flag: true },
		{ id: 2, score: null, note: null, flag: null },
		{ id: 3, score: 0, note: 'n', flag: false },
	];
	console.log(
		rows.filter((r) => r.score === 5).length,
		rows.filter((r) => r.score !== 5).length,
		rows.filter((r) => r.note === 'n').length,
		rows.filter((r) => r.note !== 'n').length,
		rows.filter((r) => r.flag === true).length,
		rows.filter((r) => r.flag === false).length,
		rows.find((r) => r.score === 0)?.id,
		rows.map((r) => r.score ?? -1),
	);
	console.log(
		kind(1),
		kind(null),
		kind(2),
		label('edit'),
		label(null),
		label('view'),
		pick(1) === 'big',
		pick(2) === 'big',
		pick(1) !== 'big',
	);
	let cur = null as string | null;
	const change = (v: string | null): void => {
		cur = v;
	};
	if (cur !== 'a') change('a');
	console.log(cur === 'a', cur);
	change(null);
	console.log(cur === 'a', cur === '', cur === null);
	const m = new Map<string, number | null>([
		['a', null],
		['b', 2],
	]);
	console.log(
		m.get('a') === 2,
		m.get('b') === 2,
		m.get('c') === 2,
		m.get('a') === null,
		m.get('c') === undefined,
	);
	const u: any = JSON.parse('{"x":null,"y":1}');
	console.log(u.x === 1, u.y === 1, u.x === null, u.z === 'q');
	const xs: (string | null)[] = ['a', null, 'b'];
	console.log(
		xs.indexOf(null),
		xs.includes('b'),
		xs.filter((x) => x === 'b'),
		xs.map((x) => (x === 'a' ? 1 : 0)),
	);
	let n: 1 | 2 | null = null;
	for (const k of [1, 2] as const) {
		if (n === 1) console.log('was one');
		n = k;
	}
	console.log(n);
	let who = null as { name: string | null } | null;
	console.log(who?.name === 'x', (who as { name: string } | null)?.name !== 'x');
	who = { name: null };
	console.log(who.name === 'x');
	let t: true | null = null;
	console.log(t === true);
	t = true;
	console.log(t === true, t !== null);
}
