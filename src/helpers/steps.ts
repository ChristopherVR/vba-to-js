// Work written once for both kinds of translation: a generator that yields what may be a Promise.
// A synchronous translation runs it to the end at once, an asynchronous one awaits its Promises.
import { notSupported } from 'vba-interpreter/runtime';

export type Steps<T> = Generator<unknown, T, unknown>;

/** Runs every step now: error 445 for a host object that answers later. */
export function runNow<T>(steps: Steps<T>): T {
	let step = steps.next();
	while (!step.done) {
		const { value } = step;
		if (value instanceof Promise) {
			value.catch(() => undefined);
			// Closes the generator, whose `finally` blocks end what it began.
			step = steps.throw(refusal());
		} else step = steps.next(value);
	}
	return step.value;
}

function refusal(): unknown {
	try {
		return notSupported('Asynchronous members in translated code');
	} catch (error) {
		return error;
	}
}

/** Runs the steps one after the other, awaiting those that are Promises: the result may be one. */
export function runSteps<T>(steps: Steps<T>, step = steps.next()): T | Promise<T> {
	while (!step.done) {
		const { value } = step;
		if (value instanceof Promise)
			return value.then(
				(v: unknown) => runSteps(steps, steps.next(v)),
				(error: unknown) => runSteps(steps, steps.throw(error)),
			);
		step = steps.next(value);
	}
	return step.value;
}

/** `runSteps` as an async function: an error at once is a rejection too. */
export const runLater = async <T>(steps: Steps<T>): Promise<T> => await runSteps(steps);
