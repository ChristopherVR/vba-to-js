// The error model of generated code: `On Error` state per procedure activation (the runtime's own
// transitions, so both executors trap identically), the `Err` object as a host object, and the
// conversion of anything thrown into what `run` reports.
import {
	ErrObject,
	hostClass,
	onError,
	onErrorState,
	resume,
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
	type VbaLocale,
	type VbaObject,
} from 'vba-interpreter/runtime';

/** A `Stop` statement: an abort (On Error cannot trap it) that keeps module state. */
export class StopRequest extends VbaAbort {
	constructor() {
		super('end', 'Stop');
	}
}

const opt = (v: Value | undefined): Value | undefined =>
	v !== undefined && given(v) ? scalar(v) : undefined;

/** The `Err` object exposed to VBA code, over the session's `ErrObject`. */
export function errHostObject(err: ErrObject, loc: VbaLocale): VbaObject {
	const num = (v: Value | undefined): number | undefined => {
		const s = opt(v);
		return s === undefined ? undefined : toLng(s, loc);
	};
	const text = (v: Value | undefined): string | undefined => {
		const s = opt(v);
		return s === undefined ? undefined : toStr(s, loc);
	};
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
					const n = num(a[0]);
					if (n === undefined) throw new VbaRuntimeError(449);
					return e.raise(n, text(a[1]), text(a[2]), text(a[3]), num(a[4]));
				},
			},
		},
	})(err);
}

/** `On Error` handling for one procedure activation. */
export class ErrorFlow {
	constructor(private readonly err: ErrObject) {}

	/** A fresh `On Error` state (mode GoTo 0). */
	readonly oeState = (): OnErrorState => onErrorState();

	/** What a trapped exception means here: `'next'`, `'handler'` or `'propagate'`. */
	readonly onError = (state: OnErrorState, e: unknown): 'next' | 'handler' | 'propagate' =>
		onError(state, this.err, e);

	/** `On Error GoTo label | Resume Next | GoTo 0`: sets the mode and clears Err. */
	readonly onErrorSet = (
		state: OnErrorState,
		mode: 'goto0' | 'next' | 'label',
		label?: string,
	): void => {
		state.mode = mode;
		state.label = label;
		this.err.clear();
	};

	/** `On Error GoTo -1`: leaves the current handler without resuming and clears Err. */
	readonly onErrorClear = (state: OnErrorState): void => {
		state.handling = false;
		this.err.clear();
	};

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
		throw new StopRequest();
	};

	/** `Error n` and internal raises: a trappable runtime error with the standard message. */
	readonly raise = (n: number): never => {
		throw new VbaRuntimeError(n);
	};
}
