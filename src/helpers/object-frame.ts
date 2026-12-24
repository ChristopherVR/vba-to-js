// What one activation of a translated procedure holds, and what a module does: the variables that
// can hold an object, looked at after each statement, and what the statement in progress borrowed.
import { VbaArray, type Value } from 'vba-interpreter/runtime';
import { arrayStore } from './array-store';
import { isRecord } from './arrays';
import { variableOf } from './byref';
import { drop, hold, isCell, peek } from './counted';
import { activity, due, owners, received } from './references';
import { fromValue } from './values';

const isStorage = (value: unknown): boolean => arrayStore(value) !== undefined || isRecord(value);

/** What tells one array from another: several proxies can stand for it. */
const storage = (value: unknown): unknown => arrayStore(value) ?? value;

/** The one array a procedure's variable can hold that is not a plain one. */
const isParamArray = (value: unknown): value is unknown[] =>
	arrayStore(value) !== undefined && arrayStore(value)?.constructor !== VbaArray;

/** The caller's variable that an element of a ParamArray stands for. */
const linkOf = (rest: unknown[], i: number): unknown => variableOf(arrayStore(rest)!, [i]);

/** An object as the queue of what is due knows it. */
const waiting = (value: unknown): Value => ({
	vt: 9,
	v: ((typeof value === 'object' && value !== null && owners.get(value)) || null) as never,
});

export type Slots = () => readonly unknown[];

/** The variables of a procedure or a module, with the references they were last seen to hold. */
export class Variables {
	private held: unknown[] = [];
	constructor(public slots: Slots) {}

	/** Acquires every new reference before dropping an old one. */
	update(): void {
		const next = this.slots();
		const old = this.held;
		let changed = next.length !== old.length;
		for (let i = 0; i < next.length; i++) {
			if (next[i] === old[i]) continue;
			changed = true;
			if (!isCell(next[i])) hold(next[i]);
		}
		if (!changed) return;
		this.held = [...next];
		for (let i = 0; i < old.length; i++) if (next[i] !== old[i] && !isCell(old[i])) drop(old[i]);
	}

	/** Leaving releases the variables in reverse order. */
	leave(): void {
		this.update();
		for (const value of this.held.reverse()) drop(peek(value));
	}
}

/**
 * One activation of a translated procedure. A caller waits for the procedures it calls, so the
 * innermost one is always the last, also while an asynchronous one waits for the host.
 */
export class ObjectFrame {
	readonly since = due.mark;
	readonly variables: Variables;
	readonly subjects = new Map<number, unknown>();
	/** The loops whose subject stays when they cannot walk it, and whether they are over. */
	readonly kept = new Map<number, boolean>();
	private borrowed: unknown[] = [];
	/** What the caller holds of what it was given. */
	readonly given: unknown[] = [];
	private cells: { cell: unknown; first: unknown }[] = [];
	/** Its ByRef parameters, once it has failed. */
	refs: readonly unknown[] = [];
	failure: unknown;
	/** What a ParamArray stood for when the procedure started, which lives as long as it runs. */
	private readonly lent: unknown[] = [];
	failed = false;

	constructor(
		slots: Slots,
		private readonly me: unknown,
	) {
		this.variables = new Variables(slots);
		hold(me);
		this.variables.update();
		for (const value of slots())
			if (isParamArray(value))
				for (let i = 0; i < value.length; i++) {
					const item = value[i];
					// An array among them is the parameter's own, and a variable counts for itself.
					if (isStorage(item) || linkOf(value, i)) continue;
					hold(item);
					this.lent.push(item);
				}
	}

	/**
	 * Holds an object made for an argument, and what the callee stores in its place when it is a
	 * cell. An array in a cell is the cell's alone.
	 */
	borrow(value: unknown): void {
		const first = peek(value);
		if (!isCell(value)) {
			// `heldObject(IIf(true, heldOperand(list), 0))` holds one array once.
			const last = this.borrowed.at(-1);
			if (isStorage(value) && last !== undefined && storage(last) === storage(value)) return;
			return this.keep(value);
		}
		if (!isStorage(first)) this.keep(first);
		this.cells.push({ cell: value, first });
	}

	/** Finds what this frame holds of what it calls `to` with. */
	handOver(to: ObjectFrame): void {
		if (!this.borrowed.length) return;
		const given = to.variables.slots().flatMap((v) => (isParamArray(v) ? [...v] : [v]));
		for (const value of given) {
			if (typeof value !== 'object' || value === null) continue;
			const at = this.borrowed.findIndex((held) => storage(held) === storage(value));
			if (at < 0) continue;
			// An array or a record that reached a parameter of its own is that parameter's alone.
			if (isStorage(value)) drop(this.borrowed.splice(at, 1)[0]);
			else to.given.push(this.borrowed[at]);
		}
	}

	/**
	 * Drops what a call that failed was given, however often the statement holds it: arrays and what
	 * it left in cells (`refs` are its ByRef parameters) in the reverse order, then the objects.
	 */
	takeBack(given: readonly unknown[], refs: readonly unknown[]): void {
		// It goes with the statement of this frame, not with what the failed procedure leaves.
		activity.depth--;
		this.giveBackTo(given, refs);
		activity.depth++;
	}

	private giveBackTo(given: readonly unknown[], refs: readonly unknown[]): void {
		if (!this.borrowed.length && !this.cells.length) return;
		const objects = new Set(given);
		for (const ref of [...refs].reverse()) {
			const at = this.cells.findIndex((c) => c.cell === ref);
			if (at >= 0) {
				objects.add(this.cells[at]!.first);
				drop(peek(this.cells.splice(at, 1)[0]!.cell));
			} else if (isStorage(ref)) {
				const held = this.borrowed.findIndex((value) => storage(value) === storage(ref));
				if (held >= 0) drop(this.borrowed.splice(held, 1)[0]);
			} else if (!isCell(ref)) objects.add(ref);
		}
		const back = this.borrowed.filter((value) => objects.has(value));
		this.borrowed = this.borrowed.filter((value) => !objects.has(value));
		for (const value of back) drop(value);
	}

	/** Holds an operand until the statement ends. */
	keep(value: unknown): void {
		hold(value);
		this.borrowed.push(value);
	}

	/** What the callee left in the cells goes in the reverse order, then what it was given. */
	giveBack(): void {
		const values = [...this.cells.reverse().map((c) => peek(c.cell)), ...this.borrowed];
		const given = this.borrowed;
		const first = received();
		this.borrowed = [];
		this.cells = [];
		for (const value of values) drop(value);
		if (due.size === 0) return;
		for (const value of first) due.rank(waiting(value), 0);
		// What is in an array given to a call that failed ends after the argument that follows it.
		if (activity.failing)
			given.forEach((value, i) => {
				const items = arrayStore(value)?.data;
				if (items && i + 1 < given.length)
					due.follow(
						items.map((item) => waiting(fromValue(item))),
						[waiting(given[i + 1])],
					);
			});
	}

	/** Gives up the subject of a loop that cannot walk it. Loops have negative slots. */
	dropLoop(subject: unknown): void {
		for (const [slot, held] of this.subjects) {
			if (slot >= 0 || held !== subject || this.kept.has(slot)) continue;
			this.subjects.delete(slot);
			return drop(held);
		}
	}

	leave(): void {
		this.giveBack();
		// What no variable held of the groups that loops walked goes first.
		for (const [slot, over] of this.kept) {
			if (!over) continue;
			drop(this.subjects.get(slot));
			this.subjects.delete(slot);
		}
		this.variables.leave();
		// With blocks in source order, then the loops, whose slots are negative.
		const order = (slot: number): number =>
			(slot < 0 ? Number.MAX_SAFE_INTEGER / 2 : 0) + Math.abs(slot);
		const slots = [...this.subjects].sort(([a], [b]) => order(a) - order(b));
		for (const [, subject] of slots) drop(subject);
		drop(this.me);
		if (!this.lent.length) return;
		activity.depth--;
		for (const item of this.lent) drop(item);
		activity.depth++;
	}
}
