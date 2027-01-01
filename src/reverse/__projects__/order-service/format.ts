import { Level } from './types';
const SYMBOLS = { EUR: '€', USD: '$', GBP: '£' } as const;
export type Currency = keyof typeof SYMBOLS;
export const DEFAULT: Currency = 'EUR';
export function money(cents: number, currency: Currency = DEFAULT): string {
	return `${SYMBOLS[currency]}${(cents / 100).toFixed(2)}`;
}
export const table = (rows: readonly (readonly unknown[])[], sep = ' | '): string[] => {
	const widths = rows.reduce<number[]>(
		(w, r) => r.map((c, i) => Math.max(w[i] ?? 0, String(c).length)),
		[],
	);
	return rows.map((r) =>
		r
			.map((c, i) =>
				typeof c === 'number' ? String(c).padStart(widths[i]!) : String(c).padEnd(widths[i]!),
			)
			.join(sep)
			.trimEnd(),
	);
};
export const lines: string[] = [];
export const log = (level: Level, text: string) => {
	if (level >= Level.Info) lines.push(`[${Level[level]}] ${text}`);
};
export default class Counter {
	private n = 0;
	static readonly START = 1;
	next = () => Counter.START + this.n++;
}
