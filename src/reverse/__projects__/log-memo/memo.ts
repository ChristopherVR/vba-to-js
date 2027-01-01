export function memoize<A extends unknown[], R>(
	f: (...a: A) => R,
	key: (...a: A) => string = (...a) => JSON.stringify(a),
) {
	const cache = new Map<string, R>();
	let hits = 0;
	const g = (...a: A): R => {
		const k = key(...a);
		if (cache.has(k)) {
			hits++;
			return cache.get(k)!;
		}
		const r = f(...a);
		cache.set(k, r);
		return r;
	};
	return { call: g, stats: () => ({ hits, size: cache.size }), clear: () => cache.clear() };
}
export const pipe =
	<T>(...fs: ((x: T) => T)[]) =>
	(x: T) =>
		fs.reduce((v, f) => f(v), x);
export const groupBy = <T, K extends string>(xs: readonly T[], k: (x: T) => K) =>
	xs.reduce((m, x) => ({ ...m, [k(x)]: [...(m[k(x)] ?? []), x] }), {} as Record<K, T[]>);
export const debounceCount = (limit: number) => {
	let n = 0;
	return () => ++n % limit === 0;
};
