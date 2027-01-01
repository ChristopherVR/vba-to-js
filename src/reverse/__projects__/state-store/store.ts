export type Action<T extends string = string, P = unknown> = { type: T; payload: P };
export type Reducer<S> = (state: S | undefined, action: Action) => S;
export function creator<T extends string, P>(type: T) {
	const make = (payload: P): Action<T, P> => ({ type, payload });
	return { type, make, match: (a: Action): a is Action<T, P> => a.type === type };
}
export function combine<S extends Record<string, unknown>>(parts: {
	[K in keyof S]: Reducer<S[K]>;
}): Reducer<S> {
	return (state, action) => {
		let changed = state === undefined;
		const next = {} as S;
		for (const key in parts) {
			next[key] = parts[key](state?.[key], action);
			changed ||= next[key] !== state?.[key];
		}
		return changed ? next : state!;
	};
}
export type Middleware<S> = (api: {
	get: () => S;
}) => (next: (a: Action) => void) => (a: Action) => void;
export function store<S>(reducer: Reducer<S>, ...wares: Middleware<S>[]) {
	let state = reducer(undefined, { type: '@@init', payload: null });
	const subs = new Set<() => void>();
	const get = () => state;
	const base = (a: Action) => {
		const was = state;
		state = reducer(state, a);
		if (state !== was) subs.forEach((f) => f());
	};
	const dispatch = wares.reduceRight((next, w) => w({ get })(next), base);
	return {
		get,
		dispatch,
		subscribe(f: () => void) {
			subs.add(f);
			return () => subs.delete(f);
		},
	};
}
