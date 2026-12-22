// Work that must be followed by something whether it succeeds or throws, now or later.
import type { MaybePromise } from 'vba-interpreter/runtime';
import { isP } from './promise';

export const andThen = <T, R>(x: MaybePromise<T>, f: (v: T) => MaybePromise<R>): MaybePromise<R> =>
	isP(x) ? x.then(f) : f(x);

/** Calls `done` once, with whether the work succeeded. */
export function finished<T>(
	start: () => MaybePromise<T>,
	done: (ok: boolean) => void,
): MaybePromise<T> {
	let work: MaybePromise<T>;
	try {
		work = start();
	} catch (e) {
		done(false);
		throw e;
	}
	if (!isP(work)) {
		done(true);
		return work;
	}
	return work.then(
		(v) => {
			done(true);
			return v;
		},
		(e: unknown) => {
			done(false);
			throw e;
		},
	);
}
