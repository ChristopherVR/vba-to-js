export type Reducer<S, A> = (state: S, action: A) => S;
export interface Store<S, A> {
	getState(): S;
	dispatch(a: A): A;
	subscribe(f: () => void): () => void;
	select<T>(f: (s: S) => T): T;
}
export function createStore<S, A>(reducer: Reducer<S, A>, initial: S): Store<S, A> {
	let state = initial;
	const subs: (() => void)[] = [];
	return {
		getState: () => state,
		dispatch(a) {
			const next = reducer(state, a);
			if (!Object.is(next, state)) {
				state = next;
				subs.slice().forEach((f) => f());
			}
			return a;
		},
		subscribe(f) {
			subs.push(f);
			return () => {
				const i = subs.indexOf(f);
				if (i >= 0) subs.splice(i, 1);
			};
		},
		select: (f) => f(state),
	};
}
