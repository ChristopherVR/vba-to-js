// How a number leaves translated code for JavaScript that is looked up at run time (a late-bound
// host member). `exact.ts` sets it for projects translated with `exactNumbers`; without it, values
// go out as they are held.
import type { Value } from 'vba-interpreter/runtime';

export const boundary: {
	/** What `target` receives for `value`, which it usually gets as `usual`. */
	exact: ((target: object, value: Value, usual: unknown) => unknown) | undefined;
} = { exact: undefined };

/** `value` as `target` receives it: `usual` unless an exact form was asked for. */
export const outgoing = (target: object, value: Value, usual: unknown): unknown =>
	boundary.exact ? boundary.exact(target, value, usual) : usual;
