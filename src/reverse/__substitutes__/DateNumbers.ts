// Dates from functions that do not say what they give.
const utc = (y: number, m: number, d = 1) => new Date(Date.UTC(y, m - 1, d));
const pick = (a: Date | null, b: Date) => a ?? b;
function later(d: Date) {
	return new Date(d.getTime() + 60_000);
}
const later2 = (d: Date) => later(d);
export function main(): void {
	const a = utc(2024, 2),
		b = utc(2024, 3);
	console.log(
		+b - +a,
		(+b - +a) / 86400000,
		Number(a),
		b > a,
		a < later(a),
		+later2(a) - +a,
		Math.max(+a, +b),
		isNaN(+a),
		isNaN(+new Date('x')),
	);
	const list = [b, a].sort((x, y) => +x - +y);
	console.log(
		list.map((d) => d.toISOString()),
		+pick(null, a) === +a,
		a.valueOf() === utc(2024, 2).valueOf(),
	);
	const o: { at?: Date } = {};
	o.at ??= a;
	console.log(+o.at, `${+b}`, -a);
	let n = 5;
	n += +a;
	console.log(n, utc(2024, 2, 3).getUTCDate());
}
