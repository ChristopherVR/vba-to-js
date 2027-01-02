// What the variables, fields and items of a program hold while it runs, as far as arrays go. VBA
// copies an array where TypeScript shares it, so each variable, field and item that holds an array
// is a holder of its own copy; a holder is stale once the array was changed through another one.

export type Kind = 'array' | 'record' | 'map' | 'set' | 'object' | 'unknown';

/** A place that holds a value: a variable (`node` is null), or a field or item of a node. */
export interface Holder {
	readonly node: string | null;
	/** The variable, or the key: `k:name`, `x:` and an expression, `last`, `e:` and a loop, or `*`. */
	readonly step: string;
}

export const keyOf = (h: Holder): string => `${h.node ?? ''}|${h.step}`;

/** The arrays and objects a value may be; empty for a basic value, undefined and null. */
export type Value = ReadonlySet<string>;

export const NOTHING: Value = new Set();

export function either(a: Value, b: Value): Value {
	if (!b.size || a === b) return a;
	if (!a.size) return b;
	// (Most paths that meet have nothing new: no set is made for those.)
	for (const n of b) if (!a.has(n)) return new Set([...a, ...b]);
	return a;
}

/** Whether two keys can be of the same item. */
export function overlaps(a: string, b: string): boolean {
	if (a === b) return true;
	return !(a.startsWith('k:') && b.startsWith('k:'));
}

/** The one array that a holder has; empty for none, null where it may be one of several. */
type Sole = string | null;

const settled = new WeakMap<ReadonlyMap<string, Value>, boolean>();

/** Whether each item has all that one stored since may have put there: meeting itself adds nothing. */
function isSettled(fields: ReadonlyMap<string, Value>): boolean {
	const known = settled.get(fields);
	if (known !== undefined) return known;
	const all = [...fields];
	const is = all.every(
		([step, v], i) =>
			step === '*' ||
			all.slice(i + 1).every(([s, held]) => !overlaps(s, step) || [...held].every((n) => v.has(n))),
	);
	settled.set(fields, is);
	return is;
}

/** An object and the older ones of the same place in the program. */
export const family = (node: string): string => node.replace(/'$/, '');

/** The key of what is in a list no more. */
const GONE = 'gone';

const pair = (a: string, b: string): string => (a < b ? `${a} = ${b}` : `${b} = ${a}`);

/** The holders at one point of the program, with what each holds. `E` tells changes apart. */
export class Heap<E> {
	readonly cells = new Map<string, Value>();
	readonly items = new Map<string, Map<string, Value>>();
	/** The nodes whose items only this heap has: a copy shares the rest until one of them changes. */
	private readonly own = new Set<string>();
	/** The changes a holder has not seen, by its key, with the key it had at the change. */
	readonly stale = new Map<string, Map<E, string>>();
	/** Holders known to have the same array, or both none, where paths of the program met. */
	private readonly same = new Set<string>();
	/** A variable and an item: the variable has the array of the item, or one that is not in the list. */
	private readonly near = new Set<string>();
	/** A parameter and the places its array may have been taken from, which have it still. */
	private readonly taken = new Set<string>();
	/** Holders that have nothing on one of the paths that met, and an array on another. */
	readonly unsure = new Set<string>();
	/** Nodes that stand for several objects. */
	readonly many = new Set<string>();
	/** Lists and objects that may hold one array under two keys. */
	readonly twice = new Set<string>();

	/** Arrays that each went into one item or field when they were made, by their place in the program. */
	private readonly once = new Set<string>();
	/** Those that the program stored again. */
	private readonly again = new Set<string>();

	/** What a test has told about places by their names, until the statement after it ends. */
	readonly told = new Map<string, (node: string) => boolean>();

	clone(): Heap<E> {
		const out = new Heap<E>();
		for (const [k, t] of this.told) out.told.set(k, t);
		for (const [k, v] of this.cells) out.cells.set(k, v);
		for (const [k, v] of this.items) out.items.set(k, v);
		this.own.clear();
		for (const [k, v] of this.stale) out.stale.set(k, new Map(v));
		for (const p of this.same) out.same.add(p);
		for (const p of this.near) out.near.add(p);
		for (const p of this.taken) out.taken.add(p);
		for (const m of this.many) out.many.add(m);
		for (const t of this.twice) out.twice.add(t);
		for (const u of this.unsure) out.unsure.add(u);
		for (const n of this.once) out.once.add(n);
		for (const n of this.again) out.again.add(n);
		return out;
	}

	get(h: Holder): Value | undefined {
		return h.node === null ? this.cells.get(h.step) : this.items.get(h.node)?.get(h.step);
	}

	/**
	 * What a holder gives when it is read: `rows[i]` is also what was stored since in `rows[j]`, as
	 * the keys may be of the same item. Undefined for an item that was not looked at yet.
	 */
	value(h: Holder): Value | undefined {
		const own = this.get(h);
		if (h.node === null || (own === undefined && h.step !== '*')) return own;
		let out = own ?? NOTHING;
		let later = h.step === '*';
		for (const [step, held] of this.items.get(h.node) ?? [])
			if (step === h.step) later = true;
			else if (later && overlaps(step, h.step)) out = either(out, held);
		return out;
	}

	/** Stores a value; it takes the place of the old one unless the holder may be another. */
	set(h: Holder, value: Value, isKnown = false): void {
		const key = keyOf(h);
		if (h.node === null) {
			const old = this.cells.get(h.step);
			// The array it had already, with a change it had not seen.
			const kept = old?.size === value.size && [...value].every((n) => old.has(n));
			const taken = kept ? [...this.taken].filter((p) => p.split(' = ').includes(key)) : [];
			this.cells.set(h.step, value);
			this.forget(key);
			for (const p of taken) this.taken.add(p);
			return;
		}
		const fields = this.fields(h.node);
		const was = fields.get(h.step);
		const weak = h.step === '*' || this.many.has(h.node);
		// The same array as before: it is shown a change, and so is the item by another key.
		const again =
			isKnown ||
			(!!was &&
				(!value.size ? !was.size : this.one(was) === this.one(value) && this.one(was) !== null));
		const shown = weak ? null : this.stale.get(key);
		for (const step of fields.keys()) {
			if (step === h.step || !overlaps(step, h.step)) continue;
			const other = keyOf({ node: h.node, step });
			if (!again) this.unpair(other);
			if (!this.isTwice(h.node))
				for (const c of shown?.keys() ?? []) this.stale.get(other)?.delete(c);
		}
		if (!again) fields.delete(h.step);
		fields.set(h.step, weak ? either(was ?? NOTHING, value) : value);
		if (weak) this.unpair(key);
		else this.forget(key);
	}

	/** Says that a variable was just given what a holder has. */
	link(a: Holder, b: Holder): void {
		this.same.add(pair(keyOf(a), keyOf(b)));
	}

	/** Says that a holder has something, and so has each that is known to have the same. */
	has(h: Holder): void {
		const key = keyOf(h);
		this.unsure.delete(key);
		for (const p of this.same) {
			const both = p.split(' = ');
			if (both.includes(key)) for (const k of both) this.unsure.delete(k);
		}
	}

	/** The items that a variable has its array from, and that have it still. */
	origins(cell: Holder): Holder[] {
		const key = keyOf(cell);
		const found: Holder[] = [];
		for (const pairs of [this.same, this.taken])
			for (const p of pairs) {
				const [a = '', b = ''] = p.split(' = ');
				const other = a === key ? b : b === key ? a : '|';
				const at = other.indexOf('|');
				if (at > 0) found.push({ node: other.slice(0, at), step: other.slice(at + 1) });
			}
		return found;
	}

	/** Says that a parameter has the array of one of some places. */
	take(param: Holder, places: readonly Holder[]): void {
		for (const h of places) this.taken.add(pair(keyOf(param), keyOf(h)));
	}

	/**
	 * Stores the array of a parameter back in the place it was taken from, with the changes that it has
	 * seen. False when nothing changed, or when something else may be in the place now.
	 */
	putBack(places: readonly Holder[], from: Holder): boolean {
		if (!places.every((h) => this.taken.has(pair(keyOf(from), keyOf(h))))) return false;
		const seen = this.stale.get(keyOf(from));
		let done = false;
		for (const h of places) {
			const twice = h.node !== null && this.isTwice(h.node);
			const held = this.value(h) ?? NOTHING;
			const others = places.some(
				(o) => o !== h && [...(this.value(o) ?? NOTHING)].some((n) => held.has(n)),
			);
			if (others) continue;
			for (const [key, changes] of this.stale) {
				const at = key.indexOf('|');
				const [node, step] = [key.slice(0, at) || null, key.slice(at + 1)];
				const own = node === h.node && step === h.step;
				const beside = node !== null && node === h.node && !twice && overlaps(step, h.step);
				if (own ? twice && (step === '*' || this.many.has(node as string)) : !beside) continue;
				for (const c of changes.keys())
					if (!seen?.has(c)) {
						changes.delete(c);
						done = true;
					}
			}
		}
		return done;
	}

	/** A holder gets the changes of its array that another one has seen. */
	show(to: Holder, from: Holder): void {
		const seen = this.stale.get(keyOf(from));
		const missed = this.stale.get(keyOf(to));
		for (const c of missed?.keys() ?? []) if (!seen?.has(c)) missed?.delete(c);
	}

	/** Says that a variable has what an item has, or an array that is nowhere in the list. */
	approach(cell: Holder, item: Holder): void {
		this.near.add(pair(keyOf(cell), keyOf(item)));
	}

	/** Says that a variable has an array that was just taken out of a list. */
	leave(cell: Holder, node: string): void {
		this.approach(cell, { node, step: GONE });
	}

	/** Says that the array of a variable is the last item of the list it was taken out of. */
	back(cell: Holder, node: string): void {
		this.near.delete(pair(keyOf(cell), keyOf({ node, step: GONE })));
		this.link(cell, { node, step: 'last' });
	}

	/** Whether the array of a variable was taken out of a list, and not put back since. */
	hasLeft(cell: Holder, node: string): boolean {
		return this.near.has(pair(keyOf(cell), keyOf({ node, step: GONE }))) && !this.isTwice(node);
	}

	/** Whether giving an item the array of a variable leaves the list without a second of it. */
	isNear(cell: Holder, item: Holder): boolean {
		if (item.step === '*') return false;
		const p = pair(keyOf(cell), keyOf(item));
		if (this.same.has(p) || this.near.has(p) || this.isSame(cell, item)) return true;
		const v = this.value(cell) ?? NOTHING;
		return ![...(this.items.get(item.node ?? '') ?? [])].some(([, held]) =>
			[...held].some((n) => v.has(n)),
		);
	}

	/** Gives a holder what it held from the start. */
	init(h: Holder, value: Value): void {
		if (h.node === null) return void this.cells.set(h.step, value);
		const fields = this.fields(h.node);
		if (fields.has(h.step)) return void fields.set(h.step, value);
		// Before the items stored since, which may be the same one by another key.
		const rest = [...fields];
		fields.clear();
		for (const [k, v] of [[h.step, value] as const, ...rest]) fields.set(k, v);
	}

	fields(node: string): Map<string, Value> {
		const known = this.items.get(node);
		if (known && this.own.has(node)) return known;
		const fields = new Map(known);
		this.items.set(node, fields);
		this.own.add(node);
		return fields;
	}

	private unpair(key: string): void {
		for (const pairs of [this.same, this.near, this.taken])
			for (const p of pairs) if (p.split(' = ').includes(key)) pairs.delete(p);
	}

	private forget(key: string): void {
		this.stale.delete(key);
		this.unsure.delete(key);
		this.unpair(key);
	}

	/** Notes that arrays go into an item or a field; `isNew`: `lists[key] = []`. */
	stored(value: Value, isNew: boolean): void {
		for (const n of value) (isNew ? this.once : this.again).add(family(n));
	}

	/** Whether a variable has an array. */
	isNamed(node: string): boolean {
		return [...this.cells.values()].some((v) => v.has(node));
	}

	/** Whether an array is in one item or field, however many of them it may be. */
	isOnce(node: string): boolean {
		return this.once.has(family(node)) && !this.again.has(family(node));
	}

	/** Ends a variable. */
	drop(cell: string): void {
		this.cells.delete(cell);
		this.forget(keyOf({ node: null, step: cell }));
	}

	*holders(): Iterable<[Holder, Value]> {
		for (const [step, v] of this.cells) yield [{ node: null, step }, v];
		for (const [node, fields] of this.items)
			for (const [step, v] of fields) yield [{ node, step }, v];
	}

	/** The holders that have one array or object and nothing else: the variables first. */
	*withOnly(node: string): Iterable<Holder> {
		for (const [step, v] of this.cells) if (v.size === 1 && v.has(node)) yield { node: null, step };
		for (const [of, fields] of this.items)
			for (const [step, v] of fields) if (v.size === 1 && v.has(node)) yield { node: of, step };
	}

	private one(v: Value | undefined): string | null {
		const [first] = v ?? [];
		return v?.size === 1 && !this.many.has(first as string) ? (first as string) : null;
	}

	/** Whether two holders hold the same array for certain (or both hold none). */
	isSame(a: Holder, b: Holder): boolean {
		if (this.same.has(pair(keyOf(a), keyOf(b)))) return true;
		const held = this.sole(a);
		return held !== null && held === this.sole(b);
	}

	/** Items whose key no longer says which one they are: all of them, or those `test` names. */
	blur(node: string, test: (step: string) => boolean): void {
		const known = this.items.get(node);
		if (!known) return;
		const before = [...known];
		const isBlurred = (step: string): boolean => step === '*' || test(step);
		if (!before.some(([step]) => isBlurred(step))) return;
		const fields = this.fields(node);
		const last = before.map(([step]) => isBlurred(step)).lastIndexOf(true);
		for (const [step, held] of before) {
			if (step === '*' || !test(step)) continue;
			const [from, to] = [keyOf({ node, step }), keyOf({ node, step: '*' })];
			fields.delete(step);
			fields.set('*', either(fields.get('*') ?? NOTHING, held));
			const changes = this.stale.get(from);
			for (const [c, at] of changes ?? []) this.mark(to, c, at);
			this.forget(from);
		}
		// What was stored before the last of them may be what it took the place of.
		const rest = fields.get('*');
		if (last < 0 || rest === undefined) return;
		fields.clear();
		before.forEach(([step, held], i) => {
			if (i === last) fields.set('*', rest);
			else if (!isBlurred(step)) fields.set(step, held);
		});
	}

	mark(key: string, change: E, at = key): void {
		let known = this.stale.get(key);
		if (!known) this.stale.set(key, (known = new Map()));
		if (!known.has(change)) known.set(change, at);
	}

	/** Whether an array may be under two keys of a list, or in two objects made in one place. */
	isTwice(node: string): boolean {
		return this.twice.has(family(node));
	}

	/**
	 * Whether `c[k] = o[k]` puts an item under the key that it has in `o`: each goes to one place, as
	 * long as `o` has it under one key and nothing else holds it.
	 */
	isCopied(from: Holder, to: Holder, value: Value): boolean {
		const { node } = from;
		if (node === null || to.node === null || from.step !== to.step) return false;
		if (!from.step.startsWith('x:') || this.isTwice(node)) return false;
		const own = new Set([node, family(node), to.node, family(to.node)].map(family));
		for (const [h, v] of this.holders())
			if (h.node !== null && !own.has(family(h.node)) && [...v].some((n) => value.has(n)))
				return false;
		return true;
	}

	/** Notes that `value` goes into an object where it may be under another key already. */
	repeat(h: Holder, all: Value): void {
		// (What is known to be no array may be anywhere.)
		const value = [...all].some((n) => n.endsWith('~'))
			? new Set([...all].filter((n) => !n.endsWith('~')))
			: all;
		if (h.node === null || !value.size) return;
		for (const p of this.near) {
			const [x = '', y = ''] = p.split(' = ');
			const [cell, gone] = x.endsWith(`|${GONE}`) ? [y, x] : [x, y];
			if (gone !== keyOf({ node: h.node, step: GONE })) continue;
			if ([...(this.cells.get(cell.slice(1)) ?? [])].some((n) => value.has(n))) this.near.delete(p);
		}
		if (this.isTwice(h.node)) return;
		const base = family(h.node);
		const held = [base, `${base}'`].some((node) =>
			[...(this.items.get(node) ?? [])].some(
				([step, v]) =>
					(step !== h.step || step === '*' || node !== h.node) && [...v].some((n) => value.has(n)),
			),
		);
		if (held || [...value].some((n) => this.many.has(n))) this.twice.add(base);
	}

	/** Makes an object of the same place in the program an older one: `node` is about to be new. */
	age(node: string): void {
		const old = `${node}'`;
		this.many.delete(node);
		const seen = this.items.has(node) || [...this.holders()].some(([, v]) => v.has(node));
		if (!seen) return;
		const swap = (v: Value): Value =>
			v.has(node) ? new Set([...v].map((n) => (n === node ? old : n))) : v;
		for (const [k, v] of this.cells) this.cells.set(k, swap(v));
		for (const [n, held] of [...this.items])
			if ([...held.values()].some((v) => v.has(node))) {
				const fields = this.fields(n);
				for (const [k, v] of held) fields.set(k, swap(v));
			}
		const fields = this.items.get(node);
		this.items.delete(node);
		const into = this.fields(old);
		for (const [step, v] of fields ?? []) into.set(step, either(into.get(step) ?? NOTHING, v));
		for (const [key, changes] of [...this.stale])
			if (key.startsWith(`${node}|`)) {
				this.stale.delete(key);
				for (const [c, at] of changes) this.mark(`${old}|${key.slice(node.length + 1)}`, c, at);
			}
		for (const key of [...this.unsure])
			if (key.startsWith(`${node}|`)) {
				this.unsure.delete(key);
				this.unsure.add(`${old}|${key.slice(node.length + 1)}`);
			}
		for (const pairs of [this.same, this.near, this.taken])
			for (const p of pairs)
				if (p.split(' = ').some((k) => k.startsWith(`${node}|`))) pairs.delete(p);
		this.many.add(old);
	}

	/** What an item that was not looked at may hold: whatever is there under a key that may be its. */
	private under(h: Holder): Value {
		let out = NOTHING;
		if (h.node === null || h.step === '*') return out;
		for (const [step, held] of this.items.get(h.node) ?? [])
			if (overlaps(step, h.step)) out = either(out, held);
		return out;
	}

	/** What holds where two paths meet. `initial` gives what an item not looked at yet holds. */
	static join<E>(a: Heap<E>, b: Heap<E>, initial: (h: Holder) => Value): Heap<E> {
		const out = a.clone();
		out.told.clear();
		for (const m of b.many) out.many.add(m);
		for (const t of b.twice) out.twice.add(t);
		for (const u of b.unsure) out.unsure.add(u);
		for (const n of b.once) out.once.add(n);
		for (const n of b.again) out.again.add(n);
		const byNode = new Map<string, Holder[]>();
		const later = (h: Holder): Value => either(a.value(h) ?? NOTHING, b.value(h) ?? NOTHING);
		const note = (h: Holder, v: Value): void => {
			for (const n of v) {
				const group = byNode.get(n);
				if (!group) byNode.set(n, [h]);
				else if (group.length < 12) group.push(h);
			}
		};
		const met = (h: Holder): void => {
			const [x, y] = [
				a.get(h) ?? either(initial(h), a.under(h)),
				b.get(h) ?? either(initial(h), b.under(h)),
			];
			if (x.size ? !y.size : y.size) out.unsure.add(keyOf(h));
			if (!a.get(h)) a.init(h, x);
			if (!b.get(h)) b.init(h, y);
			// (`rows[i]` stored on one path may be the item: the keys have no one order here.)
			const v = either(either(x, y), h.step === '*' ? NOTHING : later(h));
			if (out.get(h) !== v) out.init(h, v);
			note(h, v);
		};
		for (const step of new Set([...a.cells.keys(), ...b.cells.keys()])) met({ node: null, step });
		for (const node of new Set([...a.items.keys(), ...b.items.keys()])) {
			const [x, y] = [a.items.get(node), b.items.get(node)];
			// (Neither path changed it.)
			if (x && x === y && isSettled(x)) for (const [step, v] of x) note({ node, step }, v);
			else
				for (const step of new Set([...(x?.keys() ?? []), ...(y?.keys() ?? [])]))
					met({ node, step });
		}
		const holderOf = (key: string): Holder | undefined => {
			const at = key.indexOf('|');
			const h = { node: key.slice(0, at) || null, step: key.slice(at + 1) };
			return out.get(h) && h;
		};
		for (const [key, changes] of b.stale) for (const [c, at] of changes) out.mark(key, c, at);
		out.near.clear();
		for (const p of new Set([...a.same, ...a.near, ...b.same, ...b.near])) {
			const [x, y] = p.split(' = ').map(holderOf);
			const [cell, item] = x?.node === null ? [x, y] : [y, x];
			if (cell?.node === null && item && item.node !== null)
				if (a.isNear(cell, item) && b.isNear(cell, item)) out.near.add(p);
		}
		out.same.clear();
		for (const p of a.same) if (b.same.has(p)) out.same.add(p);
		for (const p of a.taken) if (!b.taken.has(p)) out.taken.delete(p);
		const known = new Map<Holder, readonly [Sole, Sole]>();
		const sole = (h: Holder): readonly [Sole, Sole] => {
			const at = known.get(h) ?? ([a.sole(h), b.sole(h)] as const);
			known.set(h, at);
			return at;
		};
		for (const [, group] of byNode) {
			for (const [i, h] of group.entries())
				for (const other of group.slice(i + 1)) {
					const key = pair(keyOf(h), keyOf(other));
					const [x, y] = [sole(h), sole(other)];
					if (!a.same.has(key) && (x[0] === null || x[0] !== y[0])) continue;
					if (!b.same.has(key) && (x[1] === null || x[1] !== y[1])) continue;
					out.same.add(key);
				}
		}
		return out;
	}

	/** What a holder holds for certain: one array, or none (an empty text); null for what may be more. */
	private sole(h: Holder): Sole {
		if (this.unsure.has(keyOf(h)) || h.step === '*') return null;
		if (h.node !== null && this.many.has(h.node)) return null;
		const v = this.value(h);
		return v?.size ? this.one(v) : '';
	}

	/** A text that is the same for heaps that hold the same. */
	signature(): string {
		const lines: string[] = [];
		for (const [h, v] of this.holders()) lines.push(`${keyOf(h)}:${[...v].sort().join()}`);
		for (const [k, v] of this.stale) lines.push(`!${k}${v.size}`);
		return [
			...lines,
			...this.same,
			'',
			...this.near,
			'',
			...this.taken,
			...this.twice,
			'',
			...this.unsure,
			'',
			...this.once,
			'',
			...this.again,
		]
			.sort()
			.join('\n');
	}
}
