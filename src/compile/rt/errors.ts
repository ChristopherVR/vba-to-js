// The error model of generated code: `On Error` state per procedure activation (the runtime's own
// transitions, so both executors trap identically), the `Err` object as a host object, and the
// conversion of anything thrown into what `run` reports.
import { isTrappable, VbaStop } from 'vba-interpreter/exec';
import {
	ErrObject,
	hostClass,
	onError,
	onErrorState,
	resume,
	setOnError,
	scalar,
	toLng,
	toStr,
	VbaAbort,
	VbaRuntimeError,
	vLng,
	vStr,
	EMPTY,
	given,
	type OnErrorState,
	type Value,
	type VbaEnv,
	type VbaObject,
} from 'vba-interpreter/runtime';

const opt = (v: Value | undefined): Value | undefined =>
	v !== undefined && given(v) ? scalar(v) : undefined;

/** The `Err` object exposed to VBA code, over the session's `ErrObject`. */
export function errHostObject(err: ErrObject, loc: VbaEnv): VbaObject {
	return hostClass<ErrObject>({
		name: 'ErrObject',
		defaultMember: 'Number',
		members: {
			Number: {
				get: (e) => vLng(e.number),
				let: (e, _a, v) => {
					e.number = toLng(scalar(v), loc);
				},
			},
			Description: {
				get: (e) => vStr(e.description),
				let: (e, _a, v) => {
					e.description = toStr(scalar(v), loc);
				},
			},
			Source: {
				get: (e) => vStr(e.source),
				let: (e, _a, v) => {
					e.source = toStr(scalar(v), loc);
				},
			},
			HelpFile: {
				get: (e) => vStr(e.helpFile),
				let: (e, _a, v) => {
					e.helpFile = toStr(scalar(v), loc);
				},
			},
			HelpContext: {
				get: (e) => vLng(e.helpContext),
				let: (e, _a, v) => {
					e.helpContext = toLng(scalar(v), loc);
				},
			},
			LastDllError: { get: (e) => vLng(e.lastDllError) },
			Clear: {
				call: (e) => {
					e.clear();
					return EMPTY;
				},
			},
			Raise: {
				params: ['Number', 'Source', 'Description', 'HelpFile', 'HelpContext'],
				call: (e, a) => {
					const n = opt(a[0]);
					if (n === undefined) throw new VbaRuntimeError(449);
					return e.raise(n, opt(a[1]), opt(a[2]), opt(a[3]), opt(a[4]), loc);
				},
			},
		},
	})(err);
}

/** `On Error` handling for one procedure activation. */
export class ErrorFlow {
	/** Errors that left an event handler: unhandled, whatever On Error says. */
	readonly untrappable = new WeakSet<object>();

	constructor(
		private readonly err: ErrObject,
		/** Told of each error a procedure handles. */
		private readonly trapped: () => void = () => undefined,
	) {}

	private traps(e: unknown): boolean {
		return isTrappable(e) && !(typeof e === 'object' && e !== null && this.untrappable.has(e));
	}

	/** A fresh `On Error` state (mode GoTo 0). */
	readonly oeState = (): OnErrorState => onErrorState();

	/** What a trapped exception means here: `'next'`, `'handler'` or `'propagate'`. */
	readonly onError = (state: OnErrorState, e: unknown): 'next' | 'handler' | 'propagate' => {
		if (!this.traps(e)) return 'propagate';
		const next = onError(state, this.err, e);
		if (next !== 'propagate') this.trapped();
		return next;
	};

	/** `On Error GoTo label | Resume Next | GoTo 0`: sets the mode and clears Err. */
	readonly onErrorSet = (
		state: OnErrorState,
		mode: 'goto0' | 'next' | 'label',
		label?: string,
	): void => setOnError(state, this.err, mode, label);

	/** `On Error GoTo -1`: leaves the current handler without resuming and clears Err. */
	readonly onErrorClear = (state: OnErrorState): void => setOnError(state, this.err, 'reset');

	/** `Resume`, `Resume Next`, `Resume label`: error 20 outside a handler; clears Err. */
	readonly resume = (state: OnErrorState): void => resume(state, this.err);

	/** Leaving a procedure while its handler runs (Exit Sub, End Sub) clears Err. */
	readonly leaveFrame = (state: OnErrorState): void => {
		if (state.handling) this.err.clear();
	};

	/** `End`: stops the program and resets module state (never trapped). */
	readonly end = (): never => {
		throw new VbaAbort('end', 'End');
	};

	/** `Stop`: there is no debugger, so the run halts here (never trapped). */
	readonly stop = (): never => {
		throw new VbaStop();
	};

	/**
	 * GoSub nested past the limit: error 28 (Out of stack space), which Office does not trap in the
	 * procedure that overflowed (its own On Error is bypassed); a caller may still trap it.
	 */
	readonly gosubDeep = (state: OnErrorState): never => {
		state.handling = true;
		throw new VbaRuntimeError(28);
	};

	/** `Error n` and internal raises: a trappable runtime error with the standard message. */
	readonly raise = (n: number): never => {
		throw new VbaRuntimeError(n);
	};
}
