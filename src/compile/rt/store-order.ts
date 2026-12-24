// The order in which the objects made for a property store terminate when the object it is made on
// is found last. A store that ran ends what it was given in order, and a Variant that a call gave
// for the object after that. A store that failed ends the Variants that calls gave first (the
// value, the arguments, the object), then what was made of objects for Variants. An object that a
// call declared As a class or As Object gave to work on goes before all of them.
import type { TerminationQueue, Value } from 'vba-interpreter/runtime';
import { HeldCell } from './held-cell';

/** Which of a store's operands are Variants that calls give: bits, the arguments from the third. */
export const ON_VARIANT = 1;
export const VALUE_VARIANT = 2;
export const FIRST_ARGUMENT = 4;

const objects = (x: unknown): readonly Value[] => {
	const v = x instanceof HeldCell ? x.get() : (x as Value | undefined);
	return v?.vt === 8192 ? v.v.data : v?.vt === 9 ? [v] : [];
};

export class StoreOrder {
	/** The operands of the store in progress at each call depth, in the order a failure ends them. */
	private readonly failing: (readonly Value[] | undefined)[] = [];

	constructor(
		private readonly queue: () => TerminationQueue<unknown>,
		private readonly depth: () => number,
	) {}

	/** A store on `on` begins. */
	begin(on: Value, args: readonly unknown[], value: unknown, kinds: number): void {
		const variants: Value[] = [...(kinds & VALUE_VARIANT ? objects(value) : [])];
		const made: Value[] = [];
		args.forEach((a, i) => (kinds & (FIRST_ARGUMENT << i) ? variants : made).push(...objects(a)));
		if (kinds & ON_VARIANT) {
			variants.push(on);
			this.queue().rank(on, 3);
		}
		if (!(kinds & VALUE_VARIANT)) made.push(...objects(value));
		this.failing[this.depth()] = [...variants, ...made];
	}

	/** The store ran: what it was given ends in order. */
	ran(args: readonly unknown[], value: unknown): void {
		this.follow([...args, value].flatMap(objects), 1.5);
	}

	/** A statement failed at `depth`. */
	failed(depth = this.depth()): void {
		const order = this.failing[depth];
		this.failing.length = Math.min(this.failing.length, depth);
		// What the procedure held, when the error leaves it, stays after them.
		if (order) this.follow(order, 1, order);
	}

	private follow(values: readonly Value[], rank: number, others?: readonly Value[]): void {
		const queue = this.queue();
		if (queue.size === 0) return;
		for (const v of values) queue.rank(v, rank);
		queue.follow(values, others);
	}
}
