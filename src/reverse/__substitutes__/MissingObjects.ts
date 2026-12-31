// Objects that may be missing: `found ? item : undefined`, `find(id) ?? other`, and where undefined
// is not null.
interface Part {
	k: string;
	n?: Part;
}
class Box {
	constructor(public v: number) {}
}
const pick = (ts: Part[], k: string): Part | undefined => {
	const i = ts.findIndex((t) => t.k === k);
	return i < 0 ? undefined : ts[i];
};
const orNull = (t: Part, ok: boolean): Part | null => (ok ? t : null);
const nullOr = (t: Part, no: boolean): Part | null => (no ? null : t);
const deep = (b: Box, a: boolean, c: boolean): Box | undefined =>
	a ? (c ? b : undefined) : undefined;
const lists = (xs: number[], ok: boolean): number[] | undefined => (ok ? xs : undefined);
function last(t: Part): Part {
	let cur: Part | undefined = t;
	let out = t;
	while (cur) {
		out = cur;
		cur = cur.n ? cur.n : undefined;
	}
	return out;
}
function missing(): void {
	const a: Part = { k: 'a', n: { k: 'b' } };
	const b = new Box(2);
	console.log(
		pick([a], 'a')?.k,
		pick([a], 'z')?.k,
		pick([], 'z') === undefined,
		orNull(a, false),
		orNull(a, true)!.k,
		nullOr(a, true) === null,
		nullOr(a, false)?.k,
	);
	console.log(
		deep(b, true, true)?.v,
		deep(b, true, false)?.v,
		deep(b, false, true) ?? 'none',
		last(a).k,
		lists([1], true),
		lists([1], false),
	);
	const one = Math.abs(-1) > 0 ? undefined : b;
	console.log(one, one?.v, one === undefined, typeof one);
	const holder: { box: Box | undefined; t: Part | null } = {
		box: a.k === 'q' ? b : undefined,
		t: a.k === 'a' ? a : null,
	};
	console.log(holder.box, holder.t?.k, 'box' in holder);
	let cur: Box | undefined = b;
	cur = cur.v > 5 ? cur : undefined;
	console.log(cur, !cur);
	cur = cur ? undefined : b;
	console.log(cur?.v);
	const all = [1, 2, 3].map((n) => (n % 2 ? new Box(n) : undefined));
	console.log(
		all.map((x) => x?.v ?? 0),
		all.filter((x) => x !== undefined).length,
	);
	const f = (x?: Box): string => (x ? `b${x.v}` : 'no');
	console.log(f(a.k ? b : undefined), f(a.k ? undefined : b));
}
class Leaf {
	next?: Leaf;
	prev: Leaf | null = null;
	constructor(
		public v: number,
		private readonly up?: Leaf,
	) {}
	parent(): Leaf | undefined {
		return this.up;
	}
	first(xs: Leaf[]): Leaf | null {
		return xs[0] ?? null;
	}
}
interface User {
	id: number;
	name: string;
}
const users: User[] = [{ id: 1, name: 'ann' }];
const byId = new Map(users.map((u) => [u.id, u] as const));
const find = (id: number): User | undefined => users.find((u) => u.id === id);
const nameOf = (u?: User): string => u?.name ?? 'nobody';
function size(x: number | null | undefined): string {
	return x == null ? 'none' : x > 1 ? 'many' : 'one';
}
function values(): void {
	const a = new Leaf(1);
	const b = new Leaf(2, a);
	console.log(a.next, a.prev, b.parent()?.v, a.parent(), b);
	console.log(
		find(1),
		find(2),
		[find(2), find(1)],
		{ u: find(2) },
		JSON.stringify({ u: find(2), v: a.prev }),
		`${find(3)}`,
	);
	console.log(
		nameOf(find(2)),
		nameOf(find(1)),
		find(2) ?? 'none',
		(find(1) ?? { name: 'x' }).name,
		byId.get(4) ?? null,
		a.first([]),
	);
	const r = find(2);
	const s = r ? r.name : 'gone';
	console.log(r, s, typeof r, r === undefined, r == null, size(null), size(2), size(undefined));
	const got = find(1) || undefined;
	console.log(got?.name);
	const n = byId.get(1)?.name ?? 0;
	console.log(n);
	const pair = [find(1), find(9)] as const;
	console.log(
		pair.filter(Boolean).length,
		pair.map((p) => p?.id ?? -1),
	);
}

export function main(): void {
	missing();
	values();
}
