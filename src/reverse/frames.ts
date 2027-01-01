// What a procedure is inside of while it is written: the loops and `Select Case` blocks (for
// `break` and `continue`), and the frames a `return` leaves through (an inlined callback, whose
// `return` ends one call of it, or a `finally`, which must run first). VBA's `Exit For` and
// `Exit Do` only leave the innermost loop and nothing leaves a `Select Case` early, so a jump they
// cannot make is a `GoTo` to a label the frame writes where the jump lands.
import type * as B from '@babel/types';
import type { NameAllocator } from './names-alloc';

/** The kind of block a `break` or `continue` is in. */
export type LoopKind = 'For' | 'Do' | 'Select';

export class LoopFrame {
	private continueLabel: string | null = null;
	private breakLabel: string | null = null;
	/** The place of its first line, and whether it has to be written on that line alone. */
	start = -1;
	oneLine = false;

	constructor(
		/** `Select` is a `switch` case, where a bare `break` leaves the case. */
		readonly kind: LoopKind,
		/** The TypeScript label of the statement, if any. */
		readonly label: string | null,
		private readonly names: NameAllocator,
	) {}

	/** The label at the end of the body a `continue` jumps to (made on first use). */
	continueTo(): string {
		this.continueLabel ??= this.names.fresh('Continue');
		return this.continueLabel;
	}

	/** The label after the block a `break` jumps to (made on first use). */
	breakTo(): string {
		this.breakLabel ??= this.names.fresh('Done');
		return this.breakLabel;
	}

	/** The `continue` label, when a `continue` used it. */
	get continueLabelUsed(): string | null {
		return this.continueLabel;
	}

	/** The `break` label, when a `break` used it. */
	get breakLabelUsed(): string | null {
		return this.breakLabel;
	}
}

/** Writes what a `return` does inside a frame (an inlined callback, a `try`). */
export interface ExitFrame {
	/** How many loop frames were open when the frame began (a jump to one of them leaves it). */
	readonly depth: number;
	/** Writes `return value` (or a bare `return`) as the lines the frame needs. */
	writeReturn(s: B.ReturnStatement, value: B.Expression | null): void;
	/**
	 * The lines a `break` or `continue` that leaves the frame writes before its jump (a `try`
	 * puts back the enclosing error handler), or null when no jump may leave it.
	 */
	jumpOut(): string[] | null;
	/** The lines in place of a jump that is made later, once a `finally` has run. */
	jumpLater?(s: B.BreakStatement | B.ContinueStatement): string[];
}

/** Where a jump from `frames` to `target` goes, in VBA: an `Exit` statement or a `GoTo`. */
export function jumpText(
	frames: readonly LoopFrame[],
	target: LoopFrame,
	kind: 'break' | 'continue',
): string {
	if (kind === 'continue') return `GoTo ${target.continueTo()}`;
	// `Exit For` / `Exit Do` leaves the innermost loop of that kind, whatever else is in between.
	const sameKindInside = frames
		.slice(frames.indexOf(target) + 1)
		.some((f) => f.kind === target.kind);
	if (target.kind !== 'Select' && !sameKindInside) return `Exit ${target.kind}`;
	return `GoTo ${target.breakTo()}`;
}
