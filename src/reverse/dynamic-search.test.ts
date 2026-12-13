import { expect, it } from 'vitest';
import { reverseModules } from './index';
import { runVba } from './test-support/execute';

const positions = [-1e30, -5, -4, -3, -2.9, -1, -0.9, 0, 0.9, 1, 2.9, 3, 4, 1e30, undefined];
const inputs = ['xyxz', ['x', 'y', 'x', 'z'], '', []];

it('uses string or dense array search bounds when the receiver is dynamic', async () => {
	const cases = inputs.flatMap((subject) =>
		['x', 'z', '', 'absent'].flatMap((needle) =>
			positions.map((start) => ({ subject, needle, start })),
		),
	);
	const expected = cases.map(
		({ subject, needle, start }) =>
			`${subject.indexOf(needle, start)}:${subject.includes(needle, start)}`,
	);
	const source = `function search(subject, needle: string, start): string {
	return String(subject.indexOf(needle, start)) + ':' + String(subject.includes(needle, start));
}
function omitted(subject, needle: string): string {
	return String(subject.indexOf(needle)) + ':' + String(subject.includes(needle));
}
export function Main(): void {
	${cases.map(({ subject, needle, start }) => `console.log(search(${JSON.stringify(subject)}, ${JSON.stringify(needle)}, ${start}));`).join('\n\t')}
	console.log(omitted('', ''));
	console.log(omitted(['', 'x'], ''));
	console.log(omitted([], ''));
}`;
	const reversed = reverseModules([{ fileName: 'DynamicSearch.ts', source }]);
	expect(reversed.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	expect(await runVba(reversed.modules, 'DynamicSearch.Main')).toEqual({
		lines: [...expected, '0:true', '0:true', '-1:false'],
		error: null,
	});
});

it('evaluates dynamic receiver, needle and offset once and in order', async () => {
	const source = `let order = 0;
function receiver(): any {
	order = order * 10 + 1;
	return ['x', 'y', 'x', 'z'];
}
function needle(): string {
	order = order * 10 + 2;
	return 'x';
}
function position(): number {
	order = order * 10 + 3;
	return -2.9;
}
export function Main(): void {
	console.log(receiver().indexOf(needle(), position()));
	console.log(order);
}`;
	const reversed = reverseModules([{ fileName: 'SearchOrder.ts', source }]);
	expect(reversed.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	expect(await runVba(reversed.modules, 'SearchOrder.Main')).toEqual({
		lines: ['2', '123'],
		error: null,
	});
});
