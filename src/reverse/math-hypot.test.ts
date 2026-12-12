import { expect, it } from 'vitest';

import { reverseModules } from './index';
import { runVba } from './test-support/execute';

it('preserves finite hypotenuses across scale and evaluates each argument once in order', async () => {
	const source = `let calls = 0;

function record(index: number, value: number): number {
	calls = calls * 10 + index;
	return value;
}

function bit(value: boolean): string {
	if (value) return '1';
	return '0';
}

export function Witness(): string {
	const large = Math.hypot(3e200, 4e200) / 1e200;
	const small = Math.hypot(3e-200, 4e-200) / 1e-200;
	const selected = Math.hypot(record(1, -3), record(2, 4));
	return bit(Math.abs(large - 5) < 1e-12) +
		bit(Math.abs(small - 5) < 1e-12) +
		bit(Math.hypot() === 0) +
		bit(Math.hypot(0, 0) === 0) +
		bit(Math.hypot(-7) === 7) +
		bit(Math.hypot(-3, 4, 12) === 13) +
		bit(selected === 5) +
		bit(calls === 12);
}

export function Main(): void {
	console.log(Witness());
}`;
	const reversed = reverseModules([{ fileName: 'Hypotenuse.ts', source }]);
	expect(reversed.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	expect(await runVba(reversed.modules, 'Hypotenuse.Main')).toEqual({
		lines: ['11111111'],
		error: null,
	});
});
