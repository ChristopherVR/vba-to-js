// Tables: grouping, joining, pivots, and formatting.
interface Row {
	region: string;
	product: string;
	month: number;
	qty: number;
	price: number;
}
const parse = (csv: string): Row[] => {
	const [head, ...lines] = csv
		.trim()
		.split('\n')
		.map((l) => l.split(',').map((c) => c.trim()));
	return lines.map((cells) => {
		const o = Object.fromEntries(head!.map((h, i) => [h, cells[i]!]));
		return {
			region: o.region!,
			product: o.product!,
			month: +o.month!,
			qty: Number(o.qty),
			price: parseFloat(o.price!),
		};
	});
};
function groupBy<T, K extends string | number>(xs: readonly T[], key: (x: T) => K): Map<K, T[]> {
	const out = new Map<K, T[]>();
	for (const x of xs) {
		const k = key(x);
		const g = out.get(k);
		if (g) g.push(x);
		else out.set(k, [x]);
	}
	return out;
}
const sum = <T>(xs: T[], f: (x: T) => number): number => xs.reduce((t, x) => t + f(x), 0);
function pivot(rows: Row[]): string[][] {
	const months = [...new Set(rows.map((r) => r.month))].sort((a, b) => a - b);
	const body = [...groupBy(rows, (r) => r.region)]
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([region, rs]) => {
			const cells = months.map((m) =>
				sum(
					rs.filter((r) => r.month === m),
					(r) => r.qty * r.price,
				),
			);
			return [
				region,
				...cells.map((c) => (c ? c.toFixed(1) : '-')),
				sum(cells, (c) => c).toFixed(1),
			];
		});
	return [['region', ...months.map((m) => `m${m}`), 'total'], ...body];
}
function print(table: string[][]): string {
	const widths = table[0]!.map((_, i) => Math.max(...table.map((r) => r[i]!.length)));
	return table
		.map(
			(r, n) =>
				r.map((c, i) => (i ? c.padStart(widths[i]!) : c.padEnd(widths[i]!))).join(' | ') +
				(n === 0 ? '\n' + widths.map((w) => '-'.repeat(w)).join('-+-') : ''),
		)
		.join('\n');
}
export function main(): void {
	const rows = parse(`region,product,month,qty,price
north,nut,1,10,0.5
south,bolt,1,3,2.25
north,bolt,2,4,2.25
east,nut,2,100,0.45
south,nut,3,7,0.5
north,nut,1,1,0.5`);
	console.log(print(pivot(rows)));
	const best = [...groupBy(rows, (r) => r.product)]
		.map(([p, rs]) => ({
			p,
			n: rs.length,
			qty: sum(rs, (r) => r.qty),
			avg: sum(rs, (r) => r.price) / rs.length,
		}))
		.sort((a, b) => b.qty - a.qty);
	console.log(best);
	const discount = new Map([
		['nut', 0.1],
		['bolt', 0],
	]);
	const priced = rows
		.map((r) => ({ ...r, price: r.price * (1 - (discount.get(r.product) ?? 0)) }))
		.filter(({ qty }) => qty > 3);
	for (const { region, product, ...rest } of priced)
		console.log(
			region.toUpperCase().slice(0, 2),
			product,
			rest.qty,
			rest.price.toFixed(3),
			Object.keys(rest).join('/'),
		);
	const byMonth: Record<number, string[]> = {};
	for (const r of rows) (byMonth[r.month] ??= []).push(r.region[0]!);
	console.log(
		byMonth,
		JSON.stringify(byMonth),
		rows.some((r) => r.qty > 50),
		rows.every((r) => r.qty > 1),
		rows.findIndex((r) => r.month === 2),
	);
	const [first, , third, ...others] = rows;
	console.log(
		first!.region,
		third!.product,
		others.length,
		Object.entries(first!)
			.map(([k, v]) => `${k}:${v}`)
			.join(),
	);
}
