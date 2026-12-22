// What the member lookup and the lifetimes need to know about a translated form without knowing
// what a form is (`forms.ts`): the object behind it, whose members complete the form's own.

/** Each form's host object; null for a form that only runs as code. */
export const formObjects = new WeakMap<object, object | null>();

export const isForm = (target: object): boolean => formObjects.has(target);

/** An error that left an event handler: no On Error of the code that raised the event traps it. */
const unhandled = new WeakSet<object>();

export const isUnhandled = (error: unknown): boolean =>
	typeof error === 'object' && error !== null && unhandled.has(error);

/** Runs an event handler whose errors are unhandled ones, as in Office. */
export function runUnhandled<T>(work: () => T): T {
	try {
		return work();
	} catch (error) {
		if (typeof error === 'object' && error !== null) unhandled.add(error);
		throw error;
	}
}
