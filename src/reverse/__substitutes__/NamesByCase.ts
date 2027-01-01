// Variables whose names differ from a global of the library in case alone.
function read(json: string): number {
	const object = JSON.parse(json) as { n: number[] };
	const array = Array.isArray(object.n) ? object.n : [];
	const math = Math.max(...array);
	const number = Number('5') + math;
	const string = String(number);
	return Object.keys(object).length + string.length;
}
function when(date: string): number {
	const Map1 = 1;
	return new Date(date).getTime() + Map1;
}
function wrap(error: unknown): Error {
	return error instanceof Error ? error : new Error(String(error));
}
function group(map: string[]): Map<string, number> {
	const m = new Map<string, number>();
	for (const k of map) m.set(k, k.length);
	return m;
}
function unique(set: number[]): number {
	return new Set(set).size;
}
async function later(promise: number): Promise<number> {
	const all = await Promise.all([Promise.resolve(promise), 2]);
	return all[0]! + all[1]!;
}
function twice(symbol: string, isnan: number): string {
	return symbol.repeat(2) + isNaN(isnan);
}
const regexp = (s: string) => new RegExp(s).test('abc');
export async function main(): Promise<void> {
	console.log(
		read('{"n":[1,2]}'),
		when('1970-01-02T00:00:00Z'),
		wrap('x').message,
		wrap(new TypeError('t')).name,
		group(['a', 'bb']),
		unique([1, 1, 2]),
		await later(3),
		twice('*', NaN),
		regexp('b'),
	);
	const console1 = 'done';
	console.log(console1);
}
