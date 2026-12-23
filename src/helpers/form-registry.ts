// What the member lookup and the lifetimes need to know about a translated form without knowing
// what a form is (`forms.ts`): the object behind it, whose members complete the form's own.

/** Each form's host object; null for a form that only runs as code. */
export const formObjects = new WeakMap<object, object | null>();

/** The loaded forms, in order, each with the session it belongs to. */
export const openForms = new Map<object, object>();

export const isForm = (target: object): boolean => formObjects.has(target);

/** An error that left an event handler: no On Error of the code that raised the event traps it. */
const unhandled = new WeakSet<object>();

export const isUnhandled = (error: unknown): boolean =>
	typeof error === 'object' && error !== null && unhandled.has(error);

/** Marks an error that leaves an event handler as an unhandled one, as in Office. */
export function markUnhandled(error: unknown): void {
	if (typeof error === 'object' && error !== null) unhandled.add(error);
}

/** Runs a handler of a class's event, whose errors are unhandled ones, a rejection included. */
export function runHandler<T>(run: () => T): T {
	const failed = (error: unknown): never => {
		markUnhandled(error);
		throw error;
	};
	try {
		const done = run();
		return done instanceof Promise ? (done.catch(failed) as T) : done;
	} catch (error) {
		return failed(error);
	}
}

// Handlers that wait (`async: true`) go on while the form is shown. A call of the form's own object
// (`Dialog.Show`) therefore ends after the handlers begun during it, and an error of theirs ends
// it at once, whether or not the host awaits what `raise` gives.
interface Call {
	readonly since: number;
	readonly fail: (error: unknown) => void;
}

let begun = 0;
const handlers = new Map<number, Promise<unknown>>();
const calls: Call[] = [];

/** Runs an event handler; its errors are unhandled ones. */
export function handleEvent<T>(run: () => T | Promise<T>): T | Promise<T> {
	const order = begun++;
	const failed = (error: unknown): never => {
		markUnhandled(error);
		throw error;
	};
	let done: T | Promise<T>;
	try {
		done = run();
	} catch (error) {
		return failed(error);
	}
	if (!(done instanceof Promise)) return done;
	const handler = done.catch(failed).finally(() => handlers.delete(order));
	handlers.set(order, handler);
	// What the host gets reports the error unless a call of the program does.
	const answer = handler.then((result) => result);
	handler.catch((error: unknown) => {
		const call = calls.filter((c) => c.since <= order).at(-1);
		if (!call) return;
		answer.catch(() => undefined);
		call.fail(error);
	});
	return answer;
}

/** Calls the form's host object, and waits for the handlers of the events it raised. */
export function duringEvents<T>(invoke: () => T): T {
	const since = begun;
	const answer = invoke();
	const pending = (): Promise<unknown> | undefined => {
		for (const [order, handler] of handlers) if (order >= since) return handler;
		return undefined;
	};
	if (!(answer instanceof Promise) && !pending()) return answer;
	return new Promise((resolve, reject) => {
		const call: Call = { since, fail: reject };
		calls.push(call);
		const finish = async (): Promise<unknown> => {
			const value: unknown = await answer;
			for (let handler = pending(); handler; handler = pending()) await handler;
			return value;
		};
		void finish()
			.then(resolve, reject)
			.finally(() => calls.splice(calls.indexOf(call), 1));
	}) as T;
}
