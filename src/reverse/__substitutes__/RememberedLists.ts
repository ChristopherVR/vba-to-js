// A selector that remembers a list, beside a generic function that takes objects.
type Action = { type: string };
type State = { readonly list: readonly string[] };
const select = <S, R, O>(pick: (s: S) => R, make: (r: R) => O) => {
	let last: { in: R; out: O } | null = null;
	let runs = 0;
	return {
		get: (s: S): O => {
			const r = pick(s);
			if (!last || last.in !== r) {
				runs++;
				last = { in: r, out: make(r) };
			}
			return last.out;
		},
		runs: () => runs,
	};
};
export function main(): void {
	const show = (next: (a: Action) => void) => (a: Action) => {
		next(a);
		console.log(a.type);
	};
	const go = show((a) => console.log('base', a.type));
	const count = select(
		(s: State) => s.list,
		(l) => l.length,
	);
	const s: State = { list: ['a', 'b'] };
	go({ type: 'add' });
	console.log(
		count.get(s),
		count.get(s),
		count.runs(),
		count.get({ ...s }),
		count.runs(),
		count.get({ list: [...s.list] }),
		count.runs(),
	);
}
