import { expect, it } from 'vitest';

import { reverseModules } from './index';
import { runVba } from './test-support/execute';

const data = ['x', 'y', 'x', 'z'];
const starts = [-1e30, -5, -4, -3, -2.9, -1.1, -0.9, 0, 0.9, 1, 2.9, 3, 4, 1e30, undefined];

for (const method of ['indexOf', 'lastIndexOf', 'includes'] as const) {
	it(`preserves finite ${method} positions for dense typed arrays`, async () => {
		const inputs = [
			...starts.flatMap((start) => ['x', 'z', 'missing'].map((value) => ({ value, start }))),
			{ value: 'x', start: undefined },
		];
		const calls = inputs.map(
			({ value, start }, i) =>
				`console.log(items.${method}('${value}'${i === inputs.length - 1 ? '' : `, ${start}`}));`,
		);
		const source = `export function Main(): void {
	const items = ['x', 'y', 'x', 'z'];
	const empty: string[] = [];
	${calls.join('\n\t')}
	console.log(empty.${method}('x', -1e30));
}`;
		const reversed = reverseModules([{ fileName: 'Search.ts', source }]);
		expect(reversed.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
		const expected = inputs.map(({ value, start }, i) =>
			String(i === inputs.length - 1 ? data[method](value) : data[method](value, start)),
		);
		expect(await runVba(reversed.modules, 'Search.Main')).toEqual({
			lines: [...expected, String(([] as string[])[method]('x', -1e30))],
			error: null,
		});
	});
}

it('evaluates the typed array receiver and both search arguments once in order', async () => {
	const source = `let calls = 0;
function values(): string[] {
	calls = calls * 10 + 1;
	return ['x', 'y', 'x'];
}
function value(): string {
	calls = calls * 10 + 2;
	return 'x';
}
function start(): number {
	calls = calls * 10 + 3;
	return 1;
}
export function Main(): void {
	console.log(values().indexOf(value(), start()));
	console.log(calls);
}`;
	const reversed = reverseModules([{ fileName: 'Order.ts', source }]);
	expect(reversed.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	expect(await runVba(reversed.modules, 'Order.Main')).toEqual({
		lines: ['2', '123'],
		error: null,
	});
});
