// `Error(n)` (the message of an error number) and `Erl`, which the runtime leaves to executors.
import { error as errorText, VbaAbort, VbaRuntimeError } from 'vba-interpreter/runtime';
import { isUnhandled } from './form-registry';
import { trapObjects } from './lifetime';
import { session } from './session';
import { trappedError } from './trapped';
import { toValue, unwrapOptionalValue, type Variant } from './values';

export { trappedError };

/** `Error(n)`: the message of error `n`; without `n`, the current `Err.Description`. */
export const ErrorText = (n?: Variant): string =>
	n === undefined
		? session().err.description
		: (errorText(toValue(unwrapOptionalValue(n)), session()) as { readonly v: string }).v;

/** `Error$(n)`. */
export const Error$ = ErrorText;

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
		if (!this.target || this.active) throw trappedError(error);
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
