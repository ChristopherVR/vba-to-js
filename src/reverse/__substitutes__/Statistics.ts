// Figures that are null for an empty list, with bins and a moving average.
interface Stats {
	n: number;
	min: number | null;
	max: number | null;
	mean: number | null;
	sd: number | null;
}
type Bin = { from: number; to: number; count: number };
function stats(xs: readonly number[]): Stats {
	let min: number | null = null,
		max: number | null = null,
		sum = 0;
	for (const x of xs) {
		if (min === null || x < min) min = x;
		if (max === null || x > max) max = x;
		sum += x;
	}
	const n = xs.length;
	const mean = n ? sum / n : null;
	const sd =
		mean !== null && n > 1
			? Math.sqrt(xs.reduce((a, x) => a + (x - mean) ** 2, 0) / (n - 1))
			: null;
	return { n, min, max, mean, sd };
}
const show = (v: number | null, d = 2): string => v?.toFixed(d) ?? '-';
const median = (xs: number[]): number | undefined => {
	if (!xs.length) return undefined;
	const s = [...xs].sort((a, b) => a - b);
	const m = s.length >> 1;
	return s.length % 2 ? s[m] : (s[m - 1]! + s[m]!) / 2;
};
function bins(xs: number[], k: number): Bin[] {
	const { min, max } = stats(xs);
	if (min === null || max === null) return [];
	const w = (max - min) / k || 1;
	const out: Bin[] = Array.from({ length: k }, (_, i) => ({
		from: min + i * w,
		to: min + (i + 1) * w,
		count: 0,
	}));
	for (const x of xs) out[Math.min(k - 1, Math.floor((x - min) / w))]!.count++;
	return out;
}
function* moving(xs: Iterable<number>, w: number): Generator<number | null> {
	const q: number[] = [];
	let s = 0;
	for (const x of xs) {
		q.push(x);
		s += x;
		if (q.length > w) s -= q.shift()!;
		yield q.length === w ? s / w : null;
	}
}
const outliers = (xs: number[], z = 2) => {
	const { mean, sd } = stats(xs);
	return mean === null || !sd ? [] : xs.filter((x) => Math.abs(x - mean) / sd > z);
};
export function main(): void {
	const xs = [4, 8, 15, 16, 23, 42];
	const s = stats(xs);
	console.log(s.n, show(s.min, 0), show(s.max), show(s.mean), show(s.sd, 3));
	const e = stats([]);
	console.log(e, show(e.mean));
	console.log(median(xs), median([3, 1, 2]), median([]));
	for (const b of bins(xs, 4))
		console.log(
			`${b.from.toFixed(1).padStart(5)}-${b.to.toFixed(1).padStart(5)} ${'#'.repeat(b.count)}`,
		);
	console.log(bins([], 3));
	console.log([...moving(xs, 3)].map((m) => show(m, 1)).join(' '));
	console.log(outliers([1, 1, 1, 1, 1, 1, 1, 50]), outliers([2, 2]), outliers([]));
}
