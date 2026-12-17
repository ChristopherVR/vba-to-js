import { expect, it } from 'vitest';

import { reverseModules } from './index';
import { runVba } from './test-support/execute';

// Use native strings as the oracle, including positions that point into a surrogate pair.
const bounds: readonly [number, number?][] = [
	[0],
	[1.9],
	[0, 2.9],
	[3.9, 0.9],
	[2, 2],
	[-0.9, 2],
	[1, -0.9],
	[-2.9, -1],
	[-2.9, 1.9],
	[2, -2],
	[-10, 2],
	[1, 1e30],
	[-1e30, 2],
	[1e30, -1e30],
	[2, 4],
];

for (const method of ['substring', 'slice', 'substr'] as const) {
	it(`preserves finite UTF-16 ${method} bounds without rounding or overflowing`, async () => {
		const value = 'a😀bc';
		const source = `export function Main(): void {
	const value = 'a' + String.fromCharCode(55357, 56832) + 'bc';
	${bounds.map(([a, b]) => `console.log('[' + value.${method}(${a}, ${b}) + ']');`).join('\n\t')}
	console.log('[' + value.${method}(1) + ']');
	console.log('[' + ''.${method}(1) + ']');
}`;
		const reversed = reverseModules([{ fileName: 'Bounds.ts', source }]);
		expect(reversed.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
		expect(await runVba(reversed.modules, 'Bounds.Main')).toEqual({
			lines: [...bounds.map(([a, b]) => `[${value[method](a, b)}]`), `[${value[method](1)}]`, '[]'],
			error: null,
		});
	});
}

it('evaluates receiver, start and end just once before swapping substring bounds', async () => {
	const source = `let calls = 0;
function text(): string {
	calls = calls * 10 + 1;
	return 'abcd';
}
function bound(id: number, n: number): number {
	calls = calls * 10 + id;
	return n;
}
export function Main(): void {
	console.log(text().substring(bound(2, 3.9), bound(3, 1.9)));
	console.log(calls);
}`;
	const reversed = reverseModules([{ fileName: 'Order.ts', source }]);
	expect(reversed.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	expect(await runVba(reversed.modules, 'Order.Main')).toEqual({
		lines: ['bc', '123'],
		error: null,
	});
});

it('evaluates substr operands once in order and handles a dynamic receiver', async () => {
	const source = `let calls = 0;
function text(): string {
	calls = calls * 10 + 1;
	return 'abcd';
}
function bound(id: number, n: number): number {
	calls = calls * 10 + id;
	return n;
}
function tail(value: any): string { return value.substr(-2); }
export function Main(): void {
	console.log(text().substr(bound(2, -3.9), bound(3, 1.9)));
	console.log(calls);
	console.log(tail('abcd'));
	console.log('abc'.substr());
}`;
	const reversed = reverseModules([{ fileName: 'Length.ts', source }]);
	expect(reversed.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	expect(await runVba(reversed.modules, 'Length.Main')).toEqual({
		lines: ['b', '123', 'cd', 'abc'],
		error: null,
	});
});

it('also clamps array slice positions before narrowing them to VBA Long', async () => {
	const source = `export function Main(): void {
	const values = ['a', 'b', 'c'];
	console.log(values.slice(-0.9, 2).join(''));
	console.log(values.slice(-1e30, 1e30).join(''));
	console.log(values.slice(-2.9).join(''));
}`;
	const reversed = reverseModules([{ fileName: 'Parts.ts', source }]);
	expect(reversed.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	expect(await runVba(reversed.modules, 'Parts.Main')).toEqual({
		lines: ['ab', 'abc', 'bc'],
		error: null,
	});
});
