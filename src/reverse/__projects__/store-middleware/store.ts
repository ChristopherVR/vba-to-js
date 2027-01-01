export type Listener<S> = (next: S, prev: S) => void;
export type Reducer<S, A> = (s: S, a: A) => S;
export type Middleware<S, A> = (api: { getState(): S }) => (next: (a: A) => void) => (a: A) => void;
export function createStore<S, A>(reducer: Reducer<S, A>, initial: S, ...mws: Middleware<S, A>[]) {
	let state = initial;
	const listeners = new Set<Listener<S>>();
	const base = (a: A): void => {
		const prev = state;
		state = reducer(state, a);
		if (state !== prev) listeners.forEach((l) => l(state, prev));
	};
	const api = { getState: () => state };
	const dispatch = mws.reduceRight((next, mw) => mw(api)(next), base);
	return {
		...api,
		dispatch,
		subscribe(l: Listener<S>) {
			listeners.add(l);
			return () => listeners.delete(l);
		},
	};
}
export const combine =
	<S extends Record<string, any>, A>(rs: { [K in keyof S]: Reducer<S[K], A> }): Reducer<S, A> =>
	(s, a) => {
		let same = true;
		const out = {} as S;
		for (const k in rs) {
			out[k] = rs[k]!(s[k], a);
			same &&= out[k] === s[k];
		}
		return same ? s : out;
	};
