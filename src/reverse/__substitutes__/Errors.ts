// Errors as objects: classes that extend Error, what catch is given, and errors VBA raises.
class AppError extends Error {
	constructor(message: string, readonly code: number = 1) {
		super(message);
		this.name = 'AppError';
		Object.setPrototypeOf(this, new.target.prototype);
	}
	describe(): string { return `${this.name}#${this.code}: ${this.message}`; }
}
class NotFound extends AppError {
	readonly path: string;
	constructor(path: string) {
		super('no ' + path, 404);
		this.name = 'NotFound';
		this.path = path;
	}
}
class Plain extends Error {}
class Named extends TypeError { override name = 'Named'; }

function find(path: string): string {
	if (path === 'x') throw new NotFound(path);
	if (path === 'p') throw new Plain('plain');
	if (path === 't') throw new TypeError('bad type');
	if (path === 'n') throw new Named('named');
	if (path === 'e') throw new Error('ordinary');
	if (path === 's') throw 'text';
	if (path === '0') throw new Error();
	return path + '!';
}
function kind(path: string): string {
	try {
		return find(path);
	} catch (e) {
		if (e instanceof NotFound) return `missing ${e.path} ${e.code + 1} ${e.describe()}`;
		if (e instanceof AppError) return 'app ' + e.code;
		if (e instanceof TypeError) return 'type ' + e.name + ' ' + e.message;
		if (e instanceof Error) return `error ${e.name} "${e.message}" ${e}`;
		return 'value ' + e;
	}
}
function wrap(path: string): void {
	try { find(path); }
	catch (e) {
		if (!(e instanceof AppError)) throw e;
		throw new AppError('wrapped ' + e.message, e.code * 2);
	} finally { console.log('done ' + path); }
}
function outer(path: string): string {
	try { wrap(path); return 'ok'; }
	catch (err) { return (err instanceof AppError ? 'A' + err.code : 'O') + ' ' + (err as Error).message; }
}
function text(x: number): string {
	const xs: number[] = [1];
	try { if (x > 0) throw new NotFound('gone'); } catch { /* nothing */ }
	try { if (x > 1) throw new Error('later'); return 'none'; }
	catch (e) { return e instanceof AppError ? 'wrong' : (e as Error).message + xs.length; }
}
function last(): Error | null {
	let kept: Error | null = null;
	for (const p of ['a', 'x', 'p']) {
		try { find(p); } catch (e) { kept = e as Error; }
	}
	return kept;
}
function later(): () => string {
	try { find('x'); return () => ''; }
	catch (e) { return () => (e as NotFound).path + '/' + (e as Error).message; }
}
function parts(): string {
	try { find('n'); return ''; } catch ({ message, name }: any) { return message + name; }
}
export function main(): void {
	for (const p of ['a', 'x', 'p', 't', 'n', 'e', 's', '0']) console.log(kind(p));
	console.log(outer('a'), outer('x'), outer('e'), outer('p'));
	console.log(text(1), text(2));
	const k = last();
	console.log(k instanceof Plain, k !== null && k.message, k instanceof Error);
	console.log(later()(), parts());
	const made = new NotFound('m');
	console.log(made.message, made instanceof Error, made instanceof Plain, String(made), made.toString());
}
