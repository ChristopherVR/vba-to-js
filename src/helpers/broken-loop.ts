// A For Each that On Error Resume Next goes on with although it could not start.
import { ForEachCursor, VbaRuntimeError } from 'vba-interpreter/runtime';
import { session } from './session';
import type { Ref } from './types';
import type { Variant } from './values';

/** The loops that could not start, and whether each leaves its variable as it is. */
const broken = new WeakMap<object, boolean>();

export const isBroken = (items: object): boolean => broken.has(items);

/** Whether the loop could not start because of the array itself, which leaves the variable alone. */
export const keepsVariable = (items: object): boolean => broken.get(items) === true;

/** Whether `error` leaves the variable alone: an array not allocated (92) or locked (10), or its type. */
export const ofArray = (error: unknown): boolean =>
	error instanceof OtherTypeError ||
	(error instanceof VbaRuntimeError && (error.number === 92 || error.number === 10));

/** The variable of the loop is a parameter that stands for one of another type. */
export class OtherTypeError extends VbaRuntimeError {
	constructor() {
		super(13);
	}
}

/** The error the Next of a loop that failed with `error` raises. */
export const nextError = (error: unknown): number => (error instanceof OtherTypeError ? 13 : 92);

/** The cursor of a loop that failed with `error`: its body runs once, and its Next raises again. */
export function brokenCursor(error: unknown): ForEachCursor {
	const cursor = ForEachCursor.broken();
	if (ofArray(error)) keeping.add(cursor);
	const { next } = cursor;
	if (error instanceof OtherTypeError)
		cursor.next = () => {
			try {
				return next();
			} catch {
				throw new OtherTypeError();
			}
		};
	return cursor;
}

/** Cursors of loops that could not start and leave their variable as it is. */
const keeping = new WeakSet<object>();

/** Moves on; the Next of a loop that could not start raises, and empties a Variant. */
export function nextItem(
	cursor: ForEachCursor,
	target: Ref<Variant>,
	none: null | undefined,
): ReturnType<ForEachCursor['next']> {
	try {
		return cursor.next();
	} catch (error) {
		if (cursor.broken && none === undefined && !keeping.has(cursor)) target.value = undefined;
		throw error;
	}
}

/** Marks `items`, made from a loop that could not start, as one itself. */
export function likeBroken<T extends object>(items: T, source: object): T {
	if (isBroken(source)) broken.set(items, keepsVariable(source));
	return items;
}

/** The body runs once with the element as it is, and its Next raises error 92, or `next`. */
export function brokenLoop<T>(
	items: Iterable<T>,
	error?: unknown,
	next = nextError(error),
): Generator<T> {
	const loop = once(items, next);
	broken.set(loop, ofArray(error));
	return loop;
}

function* once<T>(items: Iterable<T>, next: number): Generator<T> {
	yield* items;
	session().err.capture(new VbaRuntimeError(next));
}
