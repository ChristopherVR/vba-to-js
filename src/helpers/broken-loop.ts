// A For Each that On Error Resume Next goes on with although it could not start.
import { VbaRuntimeError } from 'vba-interpreter/runtime';
import { session } from './session';

const broken = new WeakSet<object>();

/** Whether `items` stands for a loop that could not start. */
export const isBroken = (items: object): boolean => broken.has(items);

/** Marks `items`, made from a loop that could not start, as one itself. */
export function likeBroken<T extends object>(items: T, source: object): T {
	if (isBroken(source)) broken.add(items);
	return items;
}

/** The body runs once with the element as it is, and its Next raises error 92, or `next`. */
export function brokenLoop<T>(items: Iterable<T>, next = 92): Generator<T> {
	const loop = once(items, next);
	broken.add(loop);
	return loop;
}

function* once<T>(items: Iterable<T>, next: number): Generator<T> {
	yield* items;
	session().err.capture(new VbaRuntimeError(next));
}
