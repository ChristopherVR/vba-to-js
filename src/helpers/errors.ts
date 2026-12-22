// `Error(n)` (the message of an error number) and `Erl`, which the runtime leaves to executors.
import { error as errorText, VbaAbort, VbaRuntimeError } from 'vba-interpreter/runtime';
import { isUnhandled } from './form-registry';
import { trapObjects } from './lifetime';
import { session } from './session';
import { toValue, unwrapOptionalValue, type Variant } from './values';

/** `Error(n)`: the message of error `n`; without `n`, the current `Err.Description`. */
export const ErrorText = (n?: Variant): string =>
	n === undefined
		? session().err.description
		: (errorText(toValue(unwrapOptionalValue(n)), session()) as { readonly v: string }).v;

/** `Error$(n)`. */
export const Error$ = ErrorText;

/** What each JavaScript engine says when a member of null or undefined is used. */
const NO_OBJECT =
	/^Cannot (?:read|set) propert(?:y|ies) .*?of (null|undefined)|^(null|undefined) is not an object|(?:^can't access property .*|^\S+) is (null|undefined)$/;

/**
 * An error as a handler sees it. Generated code reads fields without a check, so a member of a
 * variable that is Nothing fails as a TypeError: error 91, or 424 where a Variant is Empty.
 */
export function trappedError(e: unknown): unknown {
	if (!(e instanceof TypeError)) return e;
	const found = NO_OBJECT.exec(e.message);
	if (!found) return e;
	return new VbaRuntimeError((found[1] ?? found[2] ?? found[3]) === 'null' ? 91 : 424);
}

/**
 * Records a trapped error in Err and ends the statement that raised it. One that left an event
 * handler is unhandled: it goes on.
 */
export function captureError(error: unknown): VbaRuntimeError {
	if (isUnhandled(error)) throw error;
	const failure = session().err.capture(trappedError(error));
	trapObjects();
	return failure;
}

/** State private to a single translated procedure invocation. Err itself is shared. */
export class ErrorFrame {
	private target = '';
	private active = false;
	private current = '';
	private following = '';
	private failed = '';
	private after = '';
	private lineNumber = 0;
	private transfers = 0;
	erl = 0;

	/** Each On Error clears Err. Only GoTo -1 ends an active handler. */
	onError(mode: 'disable' | 'clear' | 'resumeNext' | 'goto', label = ''): void {
		if (mode === 'clear') this.active = false;
		else this.target = mode === 'resumeNext' ? '@next' : label;
		session().err.clear();
	}

	line(number: number): void {
		this.lineNumber = number;
	}

	/** Remember both destinations before evaluating the statement, never its value. */
	at(current: string, following: string): void {
		this.current = current;
		this.following = following;
	}

	trap(error: unknown): string {
		if (!this.target || this.active) throw error;
		const s = session();
		captureError(error);
		if (++this.transfers > s.limits.maxIterations)
			throw new VbaAbort('limit', 'VBA error handler iteration limit exceeded');
		this.erl = this.lineNumber;
		if (this.target === '@next') return this.following;
		this.active = true;
		this.failed = this.current;
		this.after = this.following;
		return this.target;
	}

	resume(kind: 'retry' | 'next' | 'label', label = ''): string {
		if (!this.active) throw new VbaRuntimeError(20);
		this.active = false;
		this.erl = 0;
		session().err.clear();
		return kind === 'retry' ? this.failed : kind === 'next' ? this.after : label;
	}

	/** A GoSub overflow bypasses this procedure's handler. A caller can still trap it. */
	returnStack() {
		const addresses: string[] = [];
		return {
			push: (address: string): void => {
				if (addresses.length >= session().limits.maxCallDepth) {
					this.active = true;
					throw new VbaRuntimeError(28);
				}
				addresses.push(address);
			},
			pop: (): string | undefined => addresses.pop(),
		};
	}

	leave(): void {
		if (this.active) session().err.clear();
	}
}

/** The handling procedure's last trapped line, reset by Resume. */
export const Erl = (frame?: ErrorFrame): number => frame?.erl ?? 0;
