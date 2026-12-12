import { expect, it } from 'vitest';
import { reverseModules } from './index';
import { runVba } from './test-support/execute';

it('preserves case-sensitive startsWith and clips and truncates its optional position', async () => {
	const source = `function bit(value: boolean): string {
	if (value) return '1';
	return '0';
}
export function Witness(): string {
	const value = 'aBcB';
	const part = 'B';
	return bit(value.startsWith(part, 1)) +
		bit(value.startsWith(part, 2)) +
		bit(value.startsWith(part, 3)) +
		bit(value.startsWith(part, 1.9)) +
		bit(value.startsWith('a', -30)) +
		bit(value.startsWith(part, 1e20)) +
		bit(value.startsWith('b', 1)) +
		bit(value.startsWith('', 1e20)) +
		bit(''.startsWith('')) +
		bit(''.startsWith(part)) +
		bit(value.startsWith(part)) +
		bit(value.startsWith('a', 0.9));
}
export function Main(): void {
	console.log(Witness());
}`;
	const reversed = reverseModules([{ fileName: 'Starts.ts', source }]);
	expect(reversed.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	expect(await runVba(reversed.modules, 'Starts.Main')).toEqual({
		lines: ['101110011001'],
		error: null,
	});
});
