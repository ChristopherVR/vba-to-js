// What one activation of a translated procedure holds, and what a module does: the variables that
// can hold an object, looked at after each statement, and what the statement in progress borrowed.
import { VbaArray, VT, type Value } from 'vba-interpreter/runtime';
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

/** The objects in an array, or `value` itself. */
const objectsOf = (value: unknown): readonly Value[] =>
	arrayStore(value)?.data.map((x) => waiting(fromValue(x))) ?? [waiting(value)];

/** Whether `value` is an array with objects in it. */
export const isHolding = (value: unknown): boolean =>
	arrayStore(value)?.data.some((x) => x.vt === VT.Object) === true;

/** What the caller lent goes with the caller's statement. */
export function atCaller(work: () => void): void {
	activity.depth--;
	work();
	activity.depth++;
}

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

	/** Leaving releases the variables from the last to the first. */
	leave(basic: boolean): void {
		this.update();
		for (const value of this.held.reverse()) {
			if (!isParamArray(value)) {
				drop(peek(value));
				continue;
			}
			const objects = basic ? [] : objectsOf(value);
			atCaller(() => drop(value));
			// What a ParamArray holds goes in the order of its elements.
			due.follow(objects);
		}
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
	/** What was held for ByVal Variant parameters, and which of it was made for one. */
	private readonly variants = new Set<unknown>();
	private readonly made = new Set<unknown>();
	private cells: { cell: unknown; first: unknown }[] = [];
	/** Its ByRef parameters, once it has failed. */
	refs: readonly unknown[] = [];
	failure: unknown;
	/** Plain Basic: what a ParamArray stood for at the start, which lives as long as it runs. */
	private readonly lent: unknown[] = [];
	failed = false;

	constructor(
		slots: Slots,
		private readonly me: unknown,
		/** A procedure of plain Basic, whose blocks give up what they hold after its variables. */
		readonly basic = false,
	) {
		this.variables = new Variables(slots);
		hold(me);
		this.variables.update();
		if (!basic) return;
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
		if (this.basic && !isStorage(first)) this.keep(first);
		this.cells.push({ cell: value, first });
	}

	/** `value` was held for a ByVal Variant parameter. */
	forVariant(value: unknown): void {
		if (typeof value === 'object' && value !== null) this.variants.add(value);
	}

	/** `value`, an object or the cell of one, was made for a Variant parameter. */
	madeForVariant(value: unknown): void {
		this.variants.add(value);
		this.made.add(value);
		for (const object of objectsOf(peek(value))) due.rank(object, 1.5);
	}

	/** Finds what this frame holds of what it calls `to` with. */
	handOver(to: ObjectFrame): void {
		if (!this.borrowed.length) return;
		const given = new Map<unknown, number>();
		for (const slot of to.variables.slots())
			for (const value of isParamArray(slot) ? slot : [slot])
				if (typeof value === 'object' && value !== null)
					given.set(storage(value), (given.get(storage(value)) ?? 0) + 1);
		const made: unknown[] = [];
		for (let i = this.borrowed.length - 1; i >= 0 && given.size > 0; i--) {
			const value = this.borrowed[i];
			const times = given.get(storage(value));
			// The parameter is a copy of an array the statement holds.
			if (times === undefined && this.made.has(value) && isHolding(value)) made.push(value);
			if (times === undefined) continue;
			if (times > 1) given.set(storage(value), times - 1);
			else given.delete(storage(value));
			// An array or a record that reached a parameter of its own is that parameter's alone, and so
			// is what a Variant took from a variable of the caller.
			if (isStorage(value) || (this.variants.has(value) && !this.made.has(value)))
				drop(this.borrowed.splice(i, 1)[0]);
			else made.push(value);
		}
		// What was made for it ends in the order the calls start, for Variants after the others.
		made.reverse();
		to.given.push(...made);
		due.follow(made.flatMap(objectsOf));
		for (const value of made)
			if (this.variants.has(value)) for (const object of objectsOf(value)) due.rank(object, 1.5);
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

	/** What variables held before a call stored in them ends before the temporaries of the statement. */
	replaced(values: readonly unknown[]): void {
		if (!this.basic) for (const value of values) due.rank(waiting(value), 0.5);
	}

	/** What the callee left in the cells of its parameters, those that are Variants last. */
	private left(): unknown[] {
		if (this.basic) return this.cells.reverse().map((c) => peek(c.cell));
		const isVariant = (c: { cell: unknown }): boolean => this.variants.has(c.cell);
		const variants = this.cells.filter(isVariant).map((c) => peek(c.cell));
		return [...this.cells.filter((c) => !isVariant(c)).map((c) => peek(c.cell)), ...variants];
	}

	/** What the callee left in the cells goes first, then what it was given. */
	giveBack(leaving = false): void {
		const values = [...this.left(), ...this.borrowed];
		const given = this.borrowed;
		const first = received();
		const variants = [...this.variants];
		const made = this.made.size > 0 ? [...this.made] : [];
		this.variants.clear();
		this.made.clear();
		this.borrowed = [];
		this.cells = [];
		for (const value of values) drop(value);
		if (due.size === 0) return;
		for (const value of first) due.rank(waiting(value), 0);
		// The procedure that made them is over: they are no more than what its statement dropped.
		if (leaving) for (const value of made) for (const x of objectsOf(peek(value))) due.rank(x, 1);
		// What is in an array given to a ByVal Variant ends after the argument that follows it when
		// the call failed; what a ParamArray was given stays in order.
		if (activity.failing)
			given.forEach((value, i) => {
				const items = variants.includes(value) ? arrayStore(value)?.data : undefined;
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
		this.giveBack(!this.basic);
		if (this.basic) return this.leaveBasic();
		// What its blocks still hold goes first, in source order (the slots of loops are negative),
		// what an expression gave as a Variant after the rest (a slot that is no whole number).
		const order = (slot: number): number =>
			(slot % 1 === 0 ? 0 : Number.MAX_SAFE_INTEGER / 2) + Math.abs(slot);
		const slots = [...this.subjects].sort(([a], [b]) => order(a) - order(b));
		for (const [, subject] of slots) drop(subject);
		this.variables.leave(this.basic);
		if (this.failed) drop(this.me);
		else atCaller(() => drop(this.me));
		this.leaveLent();
	}

	private leaveBasic(): void {
		this.variables.leave(this.basic);
		// With blocks in source order, then the loops.
		const order = (slot: number): number =>
			(slot < 0 ? Number.MAX_SAFE_INTEGER / 2 : 0) + Math.abs(slot);
		const slots = [...this.subjects].sort(([a], [b]) => order(a) - order(b));
		for (const [, subject] of slots) drop(subject);
		drop(this.me);
		this.leaveLent();
	}

	private leaveLent(): void {
		atCaller(() => this.lent.forEach(drop));
	}
}
