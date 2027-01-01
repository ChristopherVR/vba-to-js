export const LEVELS = ['debug', 'info', 'warn', 'error'] as const;
export type Level = (typeof LEVELS)[number];
export interface Entry {
	level: Level;
	text: string;
	at: number;
	data?: Record<string, unknown>;
}
export type Sink = (e: Entry) => void;
type Api = { [K in Level]: (text: string, data?: Record<string, unknown>) => void };
export function logger(
	sinks: Sink[],
	min: Level = 'info',
	now: () => number = () => 0,
): Api & { child(data: Record<string, unknown>): Api } {
	const make = (base?: Record<string, unknown>): Api =>
		Object.fromEntries(
			LEVELS.map((level) => [
				level,
				(text: string, data?: Record<string, unknown>) => {
					if (LEVELS.indexOf(level) < LEVELS.indexOf(min)) return;
					const all = base || data ? { ...base, ...data } : undefined;
					for (const s of sinks) s({ level, text, at: now(), ...(all && { data: all }) });
				},
			]),
		) as Api;
	return { ...make(), child: (data) => make(data) };
}
export const format = ({ level, text, at, data }: Entry) =>
	`${String(at).padStart(4, '0')} ${level.toUpperCase().padEnd(5)} ${text.replace(/\{(\w+)\}/g, (all, k: string) => (data && k in data ? String(data[k]) : all))}`;
