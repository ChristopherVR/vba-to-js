// An AggregateError with what was wrong.
const check = (o: Record<string, unknown>): void => {
	const bad: Error[] = [];
	for (const [k, v] of Object.entries(o))
		if (v == null) bad.push(new TypeError('no ' + k));
		else if (v === '') bad.push(new RangeError('empty ' + k));
	if (bad.length) throw new AggregateError(bad, bad.length + ' problems');
};
export function collected(): void {
	for (const o of [{ a: 1 }, { a: null, b: '', c: 3 }])
		try {
			check(o);
			console.log('ok');
		} catch (e) {
			if (e instanceof AggregateError) {
				console.log(e.name, e.message, e.errors.length, e instanceof Error);
				for (const x of e.errors) console.log(x.name, x.message, x instanceof TypeError);
			}
		}
	try {
		throw new AggregateError([1, 2]);
	} catch (e) {
		console.log((e as AggregateError).errors, (e as Error).message === '');
	}
}
