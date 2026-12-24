// More of errors: literals thrown, getters, causes, nesting, errors VBA raises, errors as values.
class HttpError extends Error {
	constructor(public status: number, message?: string, options?: { cause?: unknown }) { super(message, options); }
	override get name() { return 'HttpError' + this.status; }
	override toString() { return `[${this.status}] ${this.message}`; }
}
abstract class Shape extends Error {
	abstract area(): number;
	constructor() { super(); this.message = 'area ' + this.area(); }
}
class Sq extends Shape { area() { return 4; } }
class AssertionFailed extends Error {
	constructor(readonly expected: any, readonly actual: any) {
		super(`expected ${expected}, got ${actual}`);
		if (Error.captureStackTrace) Error.captureStackTrace(this, AssertionFailed);
	}
}
function check(a: any, b: any): asserts a { if (a !== b) throw new AssertionFailed(a, b); }
function load(n: number): string {
	try {
		if (n === 1) throw new HttpError(500, 'inner');
		if (n === 2) throw { code: 7, message: 'literal' };
		if (n === 3) throw new Sq();
		if (n === 4) check(1, 2);
		if (n === 5) throw null;
		return 'fine';
	} catch (e: unknown) {
		if (e instanceof HttpError && e.status >= 500) {
			try { throw new HttpError(501, 'outer', { cause: e }); }
			catch (e2) { const c = (e2 as HttpError).cause as HttpError; return `${e2} <- ${c.message} ${c.name} ${(e2 as Error).name}`; }
		}
		if (e instanceof Shape) return e.message + e.area();
		if (e instanceof AssertionFailed) return e.message + (e.expected + e.actual);
		if (e === null) return 'null!';
		return 'code ' + (e as { code: number }).code;
	} finally {
		console.log('finally', n);
	}
}
function describe(e: Error): string { return e.name + '|' + e.message; }
function result(n: number): string | Error { return n > 0 ? 'ok' : new Error('neg'); }
function nested(): string {
	const out: string[] = [];
	for (let i = 0; i < 3; i++) {
		try {
			try { if (i === 1) throw new HttpError(i, 'x' + i); if (i === 2) throw new Error('plain'); out.push('n' + i); }
			finally { out.push('f' + i); }
		} catch (e) { out.push(e instanceof HttpError ? 'H' + e.status : 'E' + (e as Error).message); continue; }
		out.push('end' + i);
	}
	return out.join(',');
}
function native(): string {
	try { const xs: any = null; return xs.foo.bar; }
	catch (e) { return e instanceof Error && !(e instanceof HttpError) ? 'native' : 'wrong'; }
}
const errors: Error[] = [];
export function main(): void {
	for (let i = 0; i < 6; i++) console.log(load(i));
	console.log(describe(new Error('d')), describe(new HttpError(1, 'h')));
	const r = result(0);
	if (r instanceof Error) console.log('err', r.message); else console.log(r);
	const r2 = result(1);
	console.log(r2 instanceof Error ? 'bad' : r2);
	console.log(nested());
	console.log(native());
	errors.push(new HttpError(3, 'three'), new Error('four'));
	console.log(errors.map((e) => e.message).join(), errors.filter((e) => e instanceof HttpError).length);
	try { try { throw new HttpError(9, 'nine'); } catch (e) { throw e; } }
	catch (e) { console.log((e as HttpError).status); }
}
