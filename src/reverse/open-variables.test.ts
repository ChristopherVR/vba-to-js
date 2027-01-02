import { describe, expect, it } from 'vitest';
import { reverseModules } from './index';
import { runVba } from './test-support/execute';

const run = async (source: string, fileName = 'app.js') => {
	const { modules, diagnostics } = reverseModules([{ fileName, source }]);
	expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	const { lines, error } = await runVba(modules, 'app.run');
	expect(error).toBeNull();
	return { lines, code: modules.map((m) => m.code).join('\n') };
};

describe('variables that get several kinds of value', () => {
	it('keep what plain JavaScript stores in them', async () => {
		const { lines } = await run(`
			const pick = (o, x) => (o ? x : 0);
			export function run() {
				let value = !pick(0, 1);
				value = pick(1, 'text');
				let name = '';
				name = pick(1, 5);
				console.log(value, typeof name);
			}`);
		expect(lines).toEqual(['text number']);
	});

	it('are fields and captured variables too', async () => {
		const { lines } = await run(`
			class Level { value = 1; set(v) { this.value = v; } }
			const box = () => { let last = ''; return { put: (x) => { last = x; }, read: () => last }; };
			export function run() {
				const l = new Level(), b = box();
				l.set('high');
				b.put(5);
				console.log(l.value, typeof b.read());
			}`);
		expect(lines).toEqual(['high number']);
	});

	it('leaves a variable that keeps its kind its type', async () => {
		const { code } = await run(`
			export function run() {
				let n = 0, s = '', on = false;
				for (const x of [1, 2]) { n += x; s += x; on = n > 2; }
				console.log(n, s, on);
			}`);
		expect(code).toContain('Dim n As Double');
		expect(code).toContain('Dim s As String');
		expect(code).toContain('Dim onValue As Boolean');
	});

	it('gives a field of several types its first value', async () => {
		const { lines } = await run(
			`class Cell { value: string | number = 0; }
			export function run(): void { console.log(new Cell().value); }`,
			'app.ts',
		);
		expect(lines).toEqual(['0']);
	});
});
