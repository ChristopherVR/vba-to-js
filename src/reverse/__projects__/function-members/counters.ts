export const counter = Object.assign(
	(by = 1): number => {
		counter.total += by;
		return counter.total;
	},
	{ total: 0, label: 'c' },
);

export const memo = (n: number): number => {
	const hit = memo.cache.get(n);
	if (hit !== undefined) return hit;
	const v = n < 2 ? n : memo(n - 1) + memo(n - 2);
	memo.cache.set(n, v);
	return v;
};
memo.cache = new Map<number, number>();
