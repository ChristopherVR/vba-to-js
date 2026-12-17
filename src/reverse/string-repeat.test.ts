import { expect, it } from 'vitest';
import { reverseModules } from './index';
import { runVba } from './test-support/execute';

it('truncates finite repeat counts and preserves omitted and Empty counts', async () => {
	const counts = [0, 1.9, 2.9, -0.9, undefined, null, false, true];
	const source = `export function Main(): void {
	${counts.map((n) => `console.log('[' + 'ab'.repeat(${String(n)}) + ']');`).join('\n\t')}
	console.log('[' + 'ab'.repeat() + ']');
	console.log('[' + ''.repeat(1e20) + ']');
}`;
	const result = reverseModules([{ fileName: 'Repeat.ts', source }]);
	expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	expect(await runVba(result.modules, 'Repeat.Main')).toEqual({
		lines: [...counts.map((n) => `[${'ab'.repeat(Number(n))}]`), '[]', '[]'],
		error: null,
	});
});

it('rejects a repeat count that is still negative after truncation', async () => {
	const source = `export function Main(): void { console.log(''.repeat(-1.9)); }`;
	const result = reverseModules([{ fileName: 'Negative.ts', source }]);
	expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	const output = await runVba(result.modules, 'Negative.Main');
	expect(output.lines).toEqual([]);
	expect(output.error).toMatch(/Invalid procedure call or argument/);
});

it('reports overflow before allocating when the result cannot fit a VBA String', async () => {
	const source = `export function Main(): void { console.log('ab'.repeat(1e20)); }`;
	const result = reverseModules([{ fileName: 'Oversize.ts', source }]);
	expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	const output = await runVba(result.modules, 'Oversize.Main');
	expect(output.lines).toEqual([]);
	expect(output.error).toMatch(/Overflow/);
});
