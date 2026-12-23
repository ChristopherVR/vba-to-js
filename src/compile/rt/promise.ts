// Promise detection for MaybePromise results (host objects and async procedures may answer late).
import { VbaRuntimeError, type MaybePromise } from 'vba-interpreter/runtime';

export const isP = (x: unknown): x is Promise<unknown> =>
	typeof x === 'object' && x !== null && typeof (x as { then?: unknown }).then === 'function';

/** A result a synchronous procedure needs now: a Promise means a host answered late (error 51). */
export function sy<T>(x: MaybePromise<T>): T {
	if (isP(x)) {
		x.catch(() => undefined);
		throw new VbaRuntimeError(51, 'A host object answered asynchronously in synchronous code');
	}
	return x;
}
