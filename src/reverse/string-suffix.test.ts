import { expect, it } from 'vitest';
import { reverseModules } from './index';
import { runVba } from './test-support/execute';

it('preserves case-sensitive endsWith and clips and truncates its optional end position', async () => {
	const source = `function bit(value: boolean): string {
	if (value) return '1';
	return '0';
}
export function Witness(): string {
	const value = 'aBcB';
	const part = 'B';
	return bit(value.endsWith(part, 2)) +
		bit(value.endsWith(part, 3)) +
		bit(value.endsWith(part, 1)) +
		bit(value.endsWith(part, 2.9)) +
		bit(value.endsWith('a', -30)) +
		bit(value.endsWith(part, 1e20)) +
		bit(value.endsWith('b', 2)) +
		bit(value.endsWith('', -30)) +
		bit(''.endsWith('')) +
		bit(''.endsWith(part)) +
		bit(value.endsWith(part)) +
		bit(value.endsWith('a', 1.9)) +
		bit(value.endsWith(part, undefined)) +
		bit(value.endsWith('aB', 2));
}
export function Main(): void {
	console.log(Witness());
}`;
	const reversed = reverseModules([{ fileName: 'Suffix.ts', source }]);
	expect(reversed.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	expect(await runVba(reversed.modules, 'Suffix.Main')).toEqual({
		lines: ['10010101101111'],
		error: null,
	});
});
