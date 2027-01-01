// The same names as in the other reports, for other things.
export const empty: string[] = [];
export const title = (name: string): string => name.toUpperCase();
export function show(lines: string[]): void {
	for (const line of lines) console.log(`- ${line}`);
}
export const total = (lines: string[]): number => lines.length;
