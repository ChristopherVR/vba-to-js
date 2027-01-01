export const defaults = {
	name: 'app',
	port: 80,
	tags: ['a'],
	nested: { deep: { on: true, n: 1 } },
	when: null as string | null,
};
export type Config = typeof defaults;
export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };
const isObject = (x: unknown): x is Record<string, unknown> =>
	typeof x === 'object' && x !== null && !Array.isArray(x);
export function merge<T extends object>(base: T, ...over: DeepPartial<T>[]): T {
	const out = { ...base } as Record<string, unknown>;
	for (const o of over)
		for (const [k, x] of Object.entries(o)) {
			const was = out[k];
			out[k] = isObject(was) && isObject(x) ? merge(was, x) : x;
		}
	return out as T;
}
export function* walk(o: object, path: string[] = []): Generator<[string, unknown]> {
	for (const [k, x] of Object.entries(o)) {
		const at = [...path, k];
		if (isObject(x)) yield* walk(x, at);
		else yield [at.join('.'), x];
	}
}
export const env = (text: string): Record<string, string> =>
	Object.fromEntries(
		text
			.split('\n')
			.map((l) => l.trim())
			.filter((l) => l && !l.startsWith('#'))
			.map((l) => {
				const i = l.indexOf('=');
				return [l.slice(0, i), l.slice(i + 1).replace(/^"(.*)"$/, '$1')] as const;
			}),
	);
