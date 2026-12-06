// Promise detection for MaybePromise results (host objects and async procedures may answer late).
export const isP = (x: unknown): x is Promise<unknown> =>
	typeof x === 'object' && x !== null && typeof (x as { then?: unknown }).then === 'function';
