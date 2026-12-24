// What VBA's `For Each` does with its variable that JavaScript's `for (x of items)` does not: a loop
// that comes to its end leaves it Empty or Nothing (Exit For does not), and a variable declared as
// an object takes no other value.
import { VbaRuntimeError } from 'vba-interpreter/runtime';
import { isBroken } from './broken-loop';
import { session } from './session';
import type { Variant } from './values';

/** The steps of one loop, the same for `for` and `for await`. */
class Steps {
	private started = false;

	constructor(
		private readonly end: () => void,
		private readonly check: ((item: Variant) => Variant) | undefined,
		private readonly held: (() => Variant) | undefined,
	) {}

	/**
	 * The element the variable takes. With inline Resume Next (`held` reads the variable), the body
	 * runs once more when it cannot take the first one, and the loop ends when it is a later one.
	 */
	take(item: Variant): { readonly value: Variant } | undefined {
		const first = !this.started;
		this.started = true;
		try {
			return { value: this.check ? this.check(item) : item };
		} catch (error) {
			if (!this.held || !(error instanceof VbaRuntimeError)) throw error;
			session().err.capture(error);
			return first ? { value: this.held() } : undefined;
		}
	}

	done(items: object): void {
		if (!isBroken(items)) this.end();
	}
}

/**
 * `for (x of eachOf(items, () => (x = undefined)))`: the loop's end empties the variable. `check`
 * refuses an element the variable cannot hold.
 */
export function* eachOf(
	items: Iterable<Variant>,
	end: () => void,
	check?: (item: Variant) => Variant,
	held?: () => Variant,
): Generator<Variant, void, undefined> {
	const steps = new Steps(end, check, held);
	for (const item of items) {
		const taken = steps.take(item);
		if (!taken) return;
		yield taken.value;
	}
	steps.done(items);
}

/** `eachOf` for a loop that waits. */
export async function* eachOfAsync(
	items: Iterable<Variant> | AsyncIterable<Variant>,
	end: () => void,
	check?: (item: Variant) => Variant,
	held?: () => Variant,
): AsyncGenerator<Variant, void, undefined> {
	const steps = new Steps(end, check, held);
	for await (const item of items) {
		const taken = steps.take(item);
		if (!taken) return;
		yield taken.value;
	}
	steps.done(items);
}
