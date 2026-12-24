// A For Each that On Error Resume Next goes on with although it could not start.
import { VbaRuntimeError } from 'vba-interpreter/runtime';
import { session } from './session';

/** The loops that could not start, and whether each leaves its variable as it is. */
const broken = new WeakMap<object, boolean>();

export const isBroken = (items: object): boolean => broken.has(items);

/** Whether the loop could not start because of the array itself, which leaves the variable alone. */
export const keepsVariable = (items: object): boolean => broken.get(items) === true;

/** Whether `error` is of an array that is not allocated (92) or locked (10). */
export const ofArray = (error: unknown): boolean =>
	error instanceof VbaRuntimeError && (error.number === 92 || error.number === 10);

/** Cursors of loops that could not start and leave their variable as it is. */
export const keeping = new WeakSet<object>();

/** Marks `items`, made from a loop that could not start, as one itself. */
export function likeBroken<T extends object>(items: T, source: object): T {
	if (isBroken(source)) broken.set(items, keepsVariable(source));
	return items;
}

/** The body runs once with the element as it is, and its Next raises error 92, or `next`. */
export function brokenLoop<T>(items: Iterable<T>, error?: unknown, next = 92): Generator<T> {
	const loop = once(items, next);
	broken.set(loop, ofArray(error));
	return loop;
}

function* once<T>(items: Iterable<T>, next: number): Generator<T> {
	yield* items;
	session().err.capture(new VbaRuntimeError(next));
}
