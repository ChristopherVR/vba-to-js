import { expect, it } from 'vitest';

import { reverseModules } from './index';
import { runVba } from './test-support/execute';

it('honors string includes positions, empty needles, case and evaluation order', async () => {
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
	const value = 'Abc';
	const emoji = String.fromCharCode(55357, 56832);
	const ordered = markText(1, value).includes(markText(2, 'A'), markPosition(3, 1));
	return bit(value.includes('A')) +
		bit(!value.includes('A', 1)) +
		bit(value.includes('A', -100)) +
		bit(value.includes('A', 0.9)) +
		bit(!value.includes('A', 1.1)) +
		bit(!value.includes('a')) +
		bit(!value.includes('c', 1e30)) +
		bit(value.includes('', 1e30)) +
		bit(value.includes('A', undefined)) +
		bit(''.includes('')) +
		bit(!''.includes('A')) +
		bit((emoji + 'a').includes('a', 2)) +
		bit(!(emoji + 'a').includes('a', 3)) +
		bit(!ordered) +
		bit(calls === 123);
}
export function Main(): void {
	console.log(Witness());
}`;
	const reversed = reverseModules([{ fileName: 'Includes.ts', source }]);
	expect(reversed.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	expect(await runVba(reversed.modules, 'Includes.Main')).toEqual({
		lines: ['111111111111111'],
		error: null,
	});
});
