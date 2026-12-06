// `Error(n)` (the message of an error number) and `Erl`, which the runtime leaves to executors.
import { errorMessage } from 'vba-interpreter/runtime';
import { session } from './session';

/** `Error(n)`: the message of error `n`; without `n`, the current `Err.Description`. */
export const ErrorText = (n?: number): string =>
	n === undefined ? session().err.description : n === 0 ? '' : errorMessage(n);

/** `Error$(n)`. */
export const ErrorText$ = ErrorText;

/** `Erl`: translated code has no line numbers, so it is always 0. */
export const Erl = (): number => 0;
