import { expect, it } from 'vitest';

import { reverseModules } from './index';
import { runVba } from './test-support/execute';

const positions = [
	-1e30,
	-6,
	-5,
	-4.8,
	-2.9,
	-1,
	-0.9,
	0,
	0.9,
	1,
	1.99,
	2.9,
	4,
	5,
	1e30,
	undefined,
];
const text = 'a\ud83d\ude00bc';
const array = ['a', 'b', 'c'];
const rows = [
	['charAt', 'text', (i: number | undefined) => text.charAt(i ?? 0)],
	['at', 'text', (i: number | undefined) => text.at(i ?? 0)],
	['at', 'items', (i: number | undefined) => array.at(i ?? 0)],
] as const;
const print = (s: string | undefined): string => (s === undefined ? '<missing>' : `[${s}]`);

for (const [method, receiver, expected] of rows) {
	it(`matches native ${receiver}.${method} finite positions`, async () => {
		const source = `function show(value: string | undefined): string {
	if (typeof value === 'undefined') return '<missing>';
	return '[' + value + ']';
}
export function Main(): void {
	const text = 'a' + String.fromCharCode(55357, 56832) + 'bc';
	const items = ['a', 'b', 'c'];
	const empty: string[] = [];
	${positions.map((i) => `console.log(show(${receiver}.${method}(${i})));`).join('\n\t')}
	console.log(show(${receiver}.${method}()));
	console.log(show(${receiver === 'text' ? "''" : 'empty'}.${method}(0)));
}`;
		const reversed = reverseModules([{ fileName: 'Positions.ts', source }]);
		expect(reversed.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
		expect(await runVba(reversed.modules, 'Positions.Main')).toEqual({
			lines: [
				...positions.map((i) => print(expected(i))),
				print(expected(undefined)),
				method === 'charAt' ? '[]' : '<missing>',
			],
			error: null,
		});
	});
}

it('evaluates the typed receiver and position once, before indexing', async () => {
	const source = `let order = 0;
function receiver(): string {
	order = order * 10 + 1;
	return 'abc';
}
function position(): number {
	order = order * 10 + 2;
	return -1.9;
}
export function Main(): void {
	console.log(receiver().at(position()));
	console.log(order);
}`;
	const reversed = reverseModules([{ fileName: 'Order.ts', source }]);
	expect(reversed.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	expect(await runVba(reversed.modules, 'Order.Main')).toEqual({
		lines: ['c', '12'],
		error: null,
	});
});
