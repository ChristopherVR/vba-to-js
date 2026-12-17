import { expect, it } from 'vitest';
import { reverseModules } from './index';
import { runVba } from './test-support/execute';

for (const method of ['padStart', 'padEnd'] as const) {
	it(`preserves finite target lengths and fill values in ${method}`, async () => {
		const cases = [
			[3.9, 'ab'],
			[2.9, 'abcdefgh'],
			[1.9, '0'],
			[-1e30, 'x'],
			[1e30, ''],
			[5, undefined],
			[5, null],
			[5, false],
			[5, 12],
			[5, '😀'],
			[undefined, 'X'],
		] as const;
		const source = `function measure(s: string): string {
	return s.length + ':' + s.codePointAt(0) + ':' + s.codePointAt(s.length - 1);
}
export function Main(): void {
	${cases.map(([target, fill]) => `console.log(measure('X'.${method}(${String(target)}, ${JSON.stringify(fill)})));`).join('\n\t')}
	console.log(measure('X'.${method}()));
}`;
		const result = reverseModules([{ fileName: 'Padding.ts', source }]);
		expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
		const expected = cases.map(([target, fill]) => {
			const value = 'X'[method](Number(target), fill === undefined ? undefined : String(fill));
			return `${value.length}:${value.codePointAt(0)}:${value.codePointAt(value.length - 1)}`;
		});
		expect(await runVba(result.modules, 'Padding.Main')).toEqual({
			lines: [...expected, '1:88:88'],
			error: null,
		});
	});
}

it('evaluates the receiver, target and fill once and in source order', async () => {
	const source = `let calls = 0;
function text(): string {
	calls = calls * 10 + 1;
	return 'X';
}
function target(): number {
	calls = calls * 10 + 2;
	return 4;
}
function fill(): string {
	calls = calls * 10 + 3;
	return 'ab';
}
export function Main(): void {
	console.log(text().padEnd(target(), fill()));
	console.log(calls);
}`;
	const result = reverseModules([{ fileName: 'Order.ts', source }]);
	expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	expect(await runVba(result.modules, 'Order.Main')).toEqual({
		lines: ['Xaba', '123'],
		error: null,
	});
});
