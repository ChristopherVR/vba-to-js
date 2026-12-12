import { expect, it } from 'vitest';
import { reverseModules } from './index';
import { runVba } from './test-support/execute';

it('rounds finite doubles without rounding the operand during the half-offset', async () => {
	const source = `let calls = 0;
function once(): number {
	calls += 1;
	return 2.5;
}
function bit(value: boolean): string {
	if (value) return '1';
	return '0';
}
export function Witness(): string {
	const belowHalf = 0.5 - 1 / (2 ** 54);
	const aboveHalf = 0.5 + 1 / (2 ** 53);
	const odd = (2 ** 52) + 1;
	return bit(Math.round(belowHalf) === 0) +
		bit(Math.round(0.5) === 1) +
		bit(Math.round(aboveHalf) === 1) +
		bit(Math.round(-0.5 - 1 / (2 ** 53)) === -1) +
		bit(Math.round(-0.5) === 0) +
		bit(Math.round(-1.5 - 1 / (2 ** 52)) === -2) +
		bit(Math.round(1.5) === 2) +
		bit(Math.round(odd) === odd) +
		bit(Math.round(-odd) === -odd) +
		bit(Math.round(once()) === 3) +
		bit(calls === 1);
}
export function Main(): void {
	console.log(Witness());
}`;
	const reversed = reverseModules([{ fileName: 'Rounding.ts', source }]);
	expect(reversed.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	expect(await runVba(reversed.modules, 'Rounding.Main')).toEqual({
		lines: ['11111111111'],
		error: null,
	});
});
