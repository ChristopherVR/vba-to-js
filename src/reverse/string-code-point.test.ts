import { expect, it } from 'vitest';

import { reverseModules } from './index';
import { runVba } from './test-support/execute';

const positions = [-1e30, -2, -1, -0.9, 0, 0.9, 1, 1.9, 2, 3, 4, 7, 1e30, undefined];
const samples: readonly (readonly number[])[] = [
	[],
	[65, 0, 32768, 65535],
	[55296, 56320, 56319, 57343],
	[55357, 56832, 65, 55357, 65, 56832, 55357],
];

it('reads code points at UTF-16 positions and preserves missing results', async () => {
	const source = `function show(value: number | undefined): string {
	if (typeof value === 'undefined') return '<missing>';
	return String(value);
}
export function Main(): void {
	${samples
		.map((units) => {
			const text = units.length === 0 ? "''" : `String.fromCharCode(${units.join(', ')})`;
			return [
				...positions.map((i) => `console.log(show(${text}.codePointAt(${i})));`),
				`console.log(show(${text}.codePointAt()));`,
			].join('\n\t');
		})
		.join('\n\t')}
}`;
	const reversed = reverseModules([{ fileName: 'Points.ts', source }]);
	expect(reversed.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	expect(await runVba(reversed.modules, 'Points.Main')).toEqual({
		lines: samples.flatMap((units) => {
			const text = String.fromCharCode(...units);
			return [...positions, undefined].map((i) => String(text.codePointAt(i ?? 0) ?? '<missing>'));
		}),
		error: null,
	});
});

it('evaluates the receiver and position once, in that order', async () => {
	const source = `let order = 0;
function receiver(): string {
	order = order * 10 + 1;
	return String.fromCharCode(55357, 56832);
}
function position(): number {
	order = order * 10 + 2;
	return 0.9;
}
export function Main(): void {
	const point = receiver().codePointAt(position());
	console.log(point);
	console.log(order);
}`;
	const reversed = reverseModules([{ fileName: 'Effects.ts', source }]);
	expect(reversed.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	expect(await runVba(reversed.modules, 'Effects.Main')).toEqual({
		lines: ['128512', '12'],
		error: null,
	});
});
