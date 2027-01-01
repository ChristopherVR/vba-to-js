// Text that is no JSON is a SyntaxError, also once a finally has run.
class CE extends Error {
	constructor(readonly code: string) {
		super(code);
	}
}
function f(n: number): number {
	const xs = [1, 2];
	let v: number | CE;
	try {
		v = n > 1 ? JSON.parse('{') : xs[n]!;
	} catch (e) {
		if (!(e instanceof CE)) throw e;
		v = e;
	} finally {
		console.log('fin');
	}
	if (v instanceof CE) throw v;
	return v;
}
export function main(): void {
	console.log(f(0));
	try {
		f(2);
	} catch (e) {
		console.log(e instanceof Error, (e as Error).name, e instanceof SyntaxError);
	}
}
