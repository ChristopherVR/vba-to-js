import { expect, it } from 'vitest';

import { reverseModules } from './index';
import { runVba } from './test-support/execute';

const source = `let calls = 0;
function markText(order: number, value: string): string {
	calls = calls * 10 + order;
	return value;
}
function markPosition(order: number, value: number): number {
	calls = calls * 10 + order;
	return value;
}
function bit(value: boolean): string {
	if (value) return '1';
	return '0';
}
export function Witness(): string {
	const source = 'ababa';
	const ordered = markText(1, source).lastIndexOf(markText(2, 'aba'), markPosition(3, 1));
	return bit(source.lastIndexOf('aba') === 2) +
		bit(source.lastIndexOf('aba', 2) === 2) +
		bit(source.lastIndexOf('aba', 1) === 0) +
		bit(source.lastIndexOf('aba', 1.9) === 0) +
		bit(source.lastIndexOf('aba', -100) === 0) +
		bit(source.lastIndexOf('ba', -1) === -1) +
		bit(source.lastIndexOf('aba', 1e30) === 2) +
		bit(source.lastIndexOf('ABA') === -1) +
		bit(source.lastIndexOf('') === 5) +
		bit(source.lastIndexOf('', 1.9) === 1) +
		bit(source.lastIndexOf('', -100) === 0) +
		bit(source.lastIndexOf('', undefined) === 5) +
		bit(''.lastIndexOf('') === 0) +
		bit(''.lastIndexOf('abc') === -1) +
		bit(ordered === 0) +
		bit(calls === 123);
}
export function Main(): void {
	console.log(Witness());
}`;

it('preserves string lastIndexOf positions, overlapping matches and empty needles', async () => {
	const reversed = reverseModules([{ fileName: 'Search.ts', source }]);
	expect(reversed.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	expect(await runVba(reversed.modules, 'Search.Main')).toEqual({
		lines: ['1111111111111111'],
		error: null,
	});
});
