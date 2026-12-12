import { expect, it } from 'vitest';

import { reverseModules } from './index';
import { runVba } from './test-support/execute';

const source = `let calls = 0;
function text(order: number, value: string): string {
	calls = calls * 10 + order;
	return value;
}
function position(order: number, value: number): number {
	calls = calls * 10 + order;
	return value;
}
function bit(value: boolean): string {
	if (value) return '1';
	return '0';
}
export function Witness(): string {
	const source = 'ababa';
	const emoji = String.fromCharCode(55357, 56832);
	const ordered = text(1, source).indexOf(text(2, 'aba'), position(3, 0.9));
	return bit(source.indexOf('aba') === 0) +
		bit(source.indexOf('aba', 1.1) === 2) +
		bit(source.indexOf('aba', -10) === 0) +
		bit(source.indexOf('aba', 0.9) === 0) +
		bit(source.indexOf('aba', 1e30) === -1) +
		bit(source.indexOf('ABA') === -1) +
		bit(source.indexOf('', 1e30) === 5) +
		bit(source.indexOf('', 1.9) === 1) +
		bit(source.indexOf('', -100) === 0) +
		bit(source.indexOf('aba', undefined) === 0) +
		bit(''.indexOf('') === 0) +
		bit(''.indexOf('abc') === -1) +
		bit((emoji + 'a' + emoji).indexOf(emoji, 1) === 3) +
		bit(ordered === 0) +
		bit(calls === 123);
}
export function Main(): void {
	console.log(Witness());
}`;

it('preserves string indexOf positions, empty needles and UTF-16 offsets', async () => {
	const reversed = reverseModules([{ fileName: 'Search.ts', source }]);
	expect(reversed.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	expect(await runVba(reversed.modules, 'Search.Main')).toEqual({
		lines: ['111111111111111'],
		error: null,
	});
});
