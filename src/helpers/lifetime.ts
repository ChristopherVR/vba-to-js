import { TerminationQueue, VT, collectTerminations } from 'vba-interpreter/runtime';
import { arrayStore } from './array-store';
import { find, read } from './lookup';
import { session } from './session';
import { fromValue } from './values';

/** Looking at a local during cleanup must never trigger its constructor. */
const currentInstance = new WeakMap<object, () => object | null>();

export function registerAutoNew(cell: object, peek: () => object | null): void {
	currentInstance.set(cell, peek);
}

/** Only called for storage proven private to one translated procedure. */
export function releaseLocals(...locals: (object | null)[]): void {
	const due = new TerminationQueue<object>();
	for (const local of locals) {
		if (local === null) continue;
		const array = arrayStore(local);
		if (array) {
			for (const value of array.data) {
				if (value.vt !== VT.Object || value.v === null) continue;
				const item = fromValue(value);
				if (typeof item === 'object' && item !== null) due.push(item, 0);
			}
			continue;
		}
		const peek = currentInstance.get(local);
		const instance = peek ? peek() : local;
		if (instance !== null) due.push(instance, 0);
	}
	// The runtime suppresses errors raised by a termination hook and restores Err.
	collectTerminations(due, 0, 0, session().err, (instance) => {
		const name = find(instance, ['Class_Terminate']);
		if (!name) return;
		const hook = read(instance, name);
		if (typeof hook === 'function') Reflect.apply(hook, instance, []);
	});
}

/** Evaluate the new instance first. A failed constructor leaves the previous reference intact. */
export function replaceLocal<T>(current: object | null, next: T): T {
	releaseLocals(current);
	return next;
}
