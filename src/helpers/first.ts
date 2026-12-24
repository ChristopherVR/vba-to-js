// The order VBA evaluates a statement in, where JavaScript's shows another.

/**
 * What a statement evaluates before the rest of it: `Take n, Next()` passes the `n` that `Next`
 * left behind, so it is written `vbFirst(Next(), (next) => Take(n, next))`.
 */
export function vbFirst<const A, R>(a: A, rest: (a: A) => R): R;
export function vbFirst<const A, const B, R>(a: A, b: B, rest: (a: A, b: B) => R): R;
export function vbFirst<const A, const B, const C, R>(
	a: A,
	b: B,
	c: C,
	rest: (a: A, b: B, c: C) => R,
): R;
export function vbFirst<const A extends readonly unknown[], R>(
	...args: [...values: A, rest: (...values: A) => R]
): R;
export function vbFirst(...args: unknown[]): unknown {
	const rest = args.pop() as (...values: unknown[]) => unknown;
	return rest(...args);
}

/** `vbFirst` where the rest of the statement waits. */
export async function vbFirstAsync<const A, R>(a: A, rest: (a: A) => R): Promise<Awaited<R>>;
export async function vbFirstAsync<const A, const B, R>(
	a: A,
	b: B,
	rest: (a: A, b: B) => R,
): Promise<Awaited<R>>;
export async function vbFirstAsync<const A, const B, const C, R>(
	a: A,
	b: B,
	c: C,
	rest: (a: A, b: B, c: C) => R,
): Promise<Awaited<R>>;
export async function vbFirstAsync<const A extends readonly unknown[], R>(
	...args: [...values: A, rest: (...values: A) => R]
): Promise<Awaited<R>>;
export async function vbFirstAsync(...args: unknown[]): Promise<unknown> {
	const rest = args.pop() as (...values: unknown[]) => unknown;
	return await rest(...args);
}
