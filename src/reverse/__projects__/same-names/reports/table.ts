export const empty = new Map<string, number>();
export const title = (name: string) => ({ name, width: name.length });
export function show(rows: Map<string, number>): number {
	for (const [name, value] of rows) console.log(name.padEnd(6) + value.toFixed(1));
	return rows.size;
}
export const total = (rows: Map<string, number>): number[] => [...rows.values()];
