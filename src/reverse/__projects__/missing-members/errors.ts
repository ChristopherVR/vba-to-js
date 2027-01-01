class Bad extends Error {
	constructor(m: string) {
		super(m);
		this.name = 'Bad';
	}
}
const kind = (f: () => unknown): string => {
	try {
		f();
		return 'ok';
	} catch (e) {
		return e instanceof TypeError
			? 'type ' + e.name
			: e instanceof RangeError
				? 'range'
				: e instanceof Bad
					? 'bad'
					: e instanceof Error
						? 'error ' + e.name
						: 'other';
	}
};
export function kinds(): void {
	const o: any = null;
	const u: any = {};
	console.log(
		kind(() => o.x),
		kind(() => o.f()),
		kind(() => u.f()),
		kind(() => u.a.b),
		kind(() => {
			throw new TypeError('t');
		}),
		kind(() => {
			throw new Bad('b');
		}),
		kind(() => {
			throw 3;
		}),
		kind(() => 1),
	);
}
