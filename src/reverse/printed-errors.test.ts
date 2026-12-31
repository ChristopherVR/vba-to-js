// `console.log` of an error: Node adds the stack, which VBA has nothing like, to this text.
import { expect, it } from 'vitest';
import { reverseModules } from './index';
import { runVba } from './test-support/execute';

it('prints the name and the message of an error', async () => {
	const { modules, diagnostics } = reverseModules([
		{
			fileName: 'app.ts',
			source: `
class HttpError extends Error {
	constructor(private readonly status: number, message: string) { super(message); this.name = 'HttpError'; }
	code(): number { return this.status; }
}
class Gone extends HttpError { constructor() { super(410, 'gone'); } }
class Note { name = 'n'; message = 'm'; }
export function run(): void {
	const e = new Error('plain');
	console.log(e);
	console.log([e], { type: new TypeError('t') });
	console.log(new Gone(), new Gone().code());
	try { throw new HttpError(404, 'lost'); } catch (x) { console.log('caught', x); }
	console.log(new Note());
}
`,
		},
	]);
	expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	expect(await runVba(modules, 'app.run')).toEqual({
		lines: [
			'Error: plain',
			'[ [Error: plain] ] { type: [TypeError: t] }',
			'HttpError: gone 410',
			'caught HttpError: lost',
			"Note { name: 'n', message: 'm' }",
		],
		error: null,
	});
});
