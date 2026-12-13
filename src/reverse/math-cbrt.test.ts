import { expect, it } from 'vitest';

import { reverseModules } from './index';
import { runVba } from './test-support/execute';

it('computes finite cube roots across signs and magnitudes and evaluates the input once', async () => {
	const inputs = [-8, 27, -0.125, 2, -3, 1e-300, -1e-300, 1e300, -1e300];
	const cases: readonly (readonly [string, number])[] = [
		...inputs.map((value) => [String(value), value] as const),
		['2 ** (-1074)', Number.MIN_VALUE],
		['-(2 ** (-1074))', -Number.MIN_VALUE],
		['(2 - 2 ** (-52)) * 2 ** 1023', Number.MAX_VALUE],
	];
	const comparisons = cases.map(
		([expression, value]) => `near(Math.cbrt(record(${expression})), ${Math.cbrt(value)})`,
	);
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
	return bit(Math.abs(value / target - 1) < 3e-15);
}
export function Witness(): string {
	return bit(Math.cbrt(record(0)) === 0) +
		${comparisons.join(' + ')} +
		bit(calls === ${cases.length + 1});
}
export function Main(): void {
	console.log(Witness());
}`;
	const reversed = reverseModules([{ fileName: 'Roots.ts', source }]);
	expect(reversed.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	expect(await runVba(reversed.modules, 'Roots.Main')).toEqual({
		lines: ['1'.repeat(cases.length + 2)],
		error: null,
	});
});

it('reports invalid cube root call shapes instead of dropping arguments', () => {
	const reverse = (call: string) =>
		reverseModules([
			{ fileName: 'Roots.ts', source: `export function Main() { return ${call}; }` },
		]).diagnostics.filter((d) => d.severity === 'error');
	for (const call of ['Math.cbrt()', 'Math.cbrt(8, 9)', 'Math.cbrt(...[8])']) {
		expect(reverse(call)).toEqual([
			expect.objectContaining({ message: 'Math.cbrt needs one scalar numeric argument' }),
		]);
	}
});
