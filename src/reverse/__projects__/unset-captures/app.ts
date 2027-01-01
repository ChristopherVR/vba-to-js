// Variables that closures share, tested before they have a value.
class N {
	constructor(
		readonly v: number,
		readonly next?: N,
	) {}
}
type F = (n: number) => number;
export function main(): void {
	let n: N | undefined,
		f: F | undefined,
		l: number[] | undefined,
		m: Map<string, number> | undefined,
		s: string | undefined;
	const set = (k: number) => {
		n ??= new N(k);
		f ??= (x) => x + k;
		l ??= [k];
		m ??= new Map([['k', k]]);
		s ??= 's' + k;
	};
	const show = () =>
		console.log(
			n?.v,
			f?.(1),
			l?.length,
			m?.get('k'),
			s,
			!n,
			!f,
			n === undefined,
			typeof f,
			n && n.v,
			m && m.size,
			l && l[0],
		);
	show();
	set(3);
	show();
	set(4);
	show();
	for (let i = 0; i < 2; i++) {
		let o: N | undefined;
		const g = () => {
			const was = o;
			o = new N(i, was);
			return o.next ? 'again' : 'first';
		};
		console.log(g(), g());
	}
}
