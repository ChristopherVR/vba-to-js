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
	const selected = Math.log1p(record(1e-30));
	return bit(Math.log1p(0) === 0) +
		near(selected, 1e-30) +
		near(Math.log1p(-1e-30), -1e-30) +
		near(Math.log1p(1e-16), 1e-16) +
		near(Math.log1p(-1e-16), -1e-16) +
		near(Math.log1p(1e-12), 9.999999999995e-13) +
		near(Math.log1p(-0.9999999999999999), -36.7368005696771) +
		near(Math.log1p(-0.5), -0.6931471805599453) +
		near(Math.log1p(2), 1.0986122886681096) +
		near(Math.log1p(1e300), 690.7755278982137) +
		bit(calls === 1);
}
export function Main(): void {
	console.log(Witness());
}`;

it('preserves finite Math.log1p near zero, near its domain boundary and at large values', async () => {
	const reversed = reverseModules([{ fileName: 'Logarithms.ts', source }]);
	expect(reversed.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	expect(await runVba(reversed.modules, 'Logarithms.Main')).toEqual({
		lines: ['11111111111'],
		error: null,
	});
});
