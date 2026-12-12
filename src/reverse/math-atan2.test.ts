import { expect, it } from 'vitest';

import { reverseModules } from './index';
import { runVba } from './test-support/execute';

it('preserves finite Math.atan2 quadrants, axes, scale and argument order', async () => {
	const source = `let calls = 0;
function record(index: number, value: number): number {
	calls = calls * 10 + index;
	return value;
}
function bit(value: boolean): string {
	if (value) return '1';
	return '0';
}
function near(value: number, target: number): string {
	return bit(Math.abs(value - target) < 1e-12);
}
export function Witness(): string {
	const pi = 3.141592653589793;
	const selected = Math.atan2(record(1, -1), record(2, 1));
	const tiny = Math.atan2(1e-300, 1);
	return near(Math.atan2(1, 1), pi / 4) +
		near(Math.atan2(1, -1), 3 * pi / 4) +
		near(Math.atan2(-1, -1), -3 * pi / 4) +
		near(Math.atan2(-1, 1), -pi / 4) +
		near(Math.atan2(1, 0), pi / 2) +
		near(Math.atan2(-1, 0), -pi / 2) +
		near(Math.atan2(0, -1), pi) +
		bit(Math.atan2(0, 0) === 0) +
		near(Math.atan2(1e300, 1e-300), pi / 2) +
		bit(Math.atan2(1e-300, 1e300) === 0) +
		bit(tiny > 0 && tiny < 2e-300) +
		near(selected, -pi / 4) +
		bit(calls === 12);
}
export function Main(): void {
	console.log(Witness());
}`;
	const reversed = reverseModules([{ fileName: 'Angles.ts', source }]);
	expect(reversed.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	expect(await runVba(reversed.modules, 'Angles.Main')).toEqual({
		lines: ['1111111111111'],
		error: null,
	});
});
