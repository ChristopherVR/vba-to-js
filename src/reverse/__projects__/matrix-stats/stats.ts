export const sum = (xs: Iterable<number>) => {
	let t = 0;
	for (const x of xs) t += x;
	return t;
};
export const mean = (xs: readonly number[]) => sum(xs) / xs.length;
export function quantile(xs: readonly number[], q = 0.5): number {
	const s = [...xs].sort((a, b) => a - b),
		p = (s.length - 1) * q,
		i = Math.floor(p);
	return s[i]! + ((s[i + 1] ?? s[i]!) - s[i]!) * (p - i);
}
export const histogram = (xs: readonly number[], size: number): Map<number, number> =>
	xs.reduce((m, x) => {
		const k = Math.floor(x / size) * size;
		return m.set(k, (m.get(k) ?? 0) + 1);
	}, new Map<number, number>());
export const { PI: pi, E: e } = Math;
export const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
