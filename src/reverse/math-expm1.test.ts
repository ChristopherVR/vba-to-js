import { expect, it } from 'vitest';

import { reverseModules } from './index';
import { runVba } from './test-support/execute';

const source = `let calls = 0;
function record(value: number): number {
	calls += 1;
	return value;
}
function bit(value: boolean): string {
	if (value) return '1';
	return '0';
}
function near(value: number, target: number): string {
	return bit(Math.abs(value / target - 1) < 1e-13);
}
export function Witness(): string {
	const chosen = Math.expm1(record(1e-30));
	return bit(Math.expm1(0) === 0) +
		near(chosen, 1e-30) +
		near(Math.expm1(-1e-30), -1e-30) +
		near(Math.expm1(1e-12), 1.0000000000005e-12) +
		near(Math.expm1(-1e-12), -9.999999999995e-13) +
		near(Math.expm1(0.5), 0.6487212707001282) +
		near(Math.expm1(-0.5), -0.3934693402873666) +
		near(Math.expm1(1), 1.718281828459045) +
		near(Math.expm1(700), 1.0142320547350045e304) +
		bit(Math.expm1(-1e300) === -1) +
		bit(calls === 1);
}
export function Main(): void {
	console.log(Witness());
}`;

it('preserves finite Math.expm1 near zero and across representable magnitudes', async () => {
	const reversed = reverseModules([{ fileName: 'Exponentials.ts', source }]);
	expect(reversed.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	expect(await runVba(reversed.modules, 'Exponentials.Main')).toEqual({
		lines: ['11111111111'],
		error: null,
	});
});
