// What one activation of a translated procedure holds, and what a module does: the variables that
// can hold an object, looked at after each statement, and what the statement in progress borrowed.
import { drop, hold, isCell, peek } from './counted';
import { due } from './references';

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
	private borrowed: unknown[] = [];
	private cells: unknown[] = [];
	failure: unknown;
	failed = false;

	constructor(
		slots: Slots,
		private readonly me: unknown,
	) {
		this.variables = new Variables(slots);
		hold(me);
		this.variables.update();
	}

	/** Holds an argument, and what the callee stores in its place when it is a cell. */
	borrow(value: unknown): void {
		const first = peek(value);
		hold(first);
		this.borrowed.push(first);
		if (isCell(value)) this.cells.push(value);
	}

	/** What the callee left in the cells goes in the reverse order, then what it was given. */
	giveBack(): void {
		const values = [...this.cells.reverse().map(peek), ...this.borrowed];
		if (!values.length) return;
		this.borrowed = [];
		this.cells = [];
		for (const value of values) drop(value);
	}

	leave(): void {
		this.giveBack();
		this.variables.leave();
		// With blocks in source order, then the loops, whose slots are negative.
		const order = (slot: number): number =>
			(slot < 0 ? Number.MAX_SAFE_INTEGER / 2 : 0) + Math.abs(slot);
		const slots = [...this.subjects].sort(([a], [b]) => order(a) - order(b));
		for (const [, subject] of slots) drop(subject);
		drop(this.me);
	}
}
