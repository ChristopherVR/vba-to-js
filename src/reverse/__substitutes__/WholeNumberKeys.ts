// Keys that are whole numbers come first, in order, however they were added.
type Dict = { [k: string]: number };
export function main(): void {
	const o: Dict = { b: 1, 2: 2, a: 3, 1: 4 };
	console.log(Object.keys(o).join(), JSON.stringify(o));
	const c: Dict = {};
	for (const n of [30, 4, 30, 100]) c[n] = (c[n] ?? 0) + 1;
	console.log(c, Object.entries(c));
	for (const k in c) console.log(k);
	const byLen = ['aaa', 'b', 'cc', 'd'].reduce<Record<number, string[]>>((m, w) => {
		(m[w.length] ??= []).push(w);
		return m;
	}, {});
	console.log(byLen);
}
