export type Result<T, E = string> = { ok: true; value: T } | { ok: false; error: E };
export const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });
export const err = <E>(error: E): Result<never, E> => ({ ok: false, error });
export function map<T, U, E>(r: Result<T, E>, f: (t: T) => U): Result<U, E> {
	return r.ok ? ok(f(r.value)) : r;
}
export function chain<T, U, E>(r: Result<T, E>, f: (t: T) => Result<U, E>): Result<U, E> {
	return r.ok ? f(r.value) : r;
}
export function all<T, E>(rs: Result<T, E>[]): Result<T[], E[]> {
	const bad = rs.filter((r): r is { ok: false; error: E } => !r.ok);
	return bad.length
		? err(bad.map((b) => b.error))
		: ok(rs.map((r) => (r as { ok: true; value: T }).value));
}
