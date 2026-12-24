// The cursors of the For Each loops of a resumable procedure. VBA keeps the array locked until the
// loop comes to its end, Exit For leaves it, or the procedure ends: not when a jump or an error
// leaves the loop.
import { ForEachCursor, VbaRuntimeError, type Value } from 'vba-interpreter/runtime';

/** The cursor of an array; with `copies`, the array is a value of the loop's own. */
export class ArrayCursor extends ForEachCursor {
	open = true;

	constructor(
		source: Value,
		readonly copies: boolean,
	) {
		super(source);
		// The array of a variable the value was copied from is free.
		const array = copies && source.vt === 8192 ? source.v : undefined;
		if (array) array.locked--;
		const end = this.close;
		this.close = () => {
			if (array && this.open) array.locked++;
			this.open = false;
			end();
		};
	}

	/** The loop could not start again: its body runs with the element as it is, and then goes on. */
	stay(): void {
		const { next } = this;
		this.broken = true;
		this.next = () => {
			this.next = () => {
				this.broken = false;
				this.next = next;
				return next();
			};
			return true;
		};
	}
}

/** Whether a jump left the loop of `cursor`, whose array is still locked. */
export const leftOpen = (cursor: unknown): cursor is ArrayCursor =>
	cursor instanceof ArrayCursor && cursor.open;

/**
 * Ends the last run of a loop that starts again. One that a jump left lets go of its variable now
 * that the new one is known, but cannot take another copy of a value (error 10).
 */
export function endLast(last: unknown): void {
	if (!leftOpen(last)) return;
	if (last.copies) {
		last.stay();
		throw new VbaRuntimeError(10);
	}
	last.close();
}
