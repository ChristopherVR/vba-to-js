import { expect, it } from 'vitest';
import { reverseModules } from './index';
import { runVba } from './test-support/execute';

function js(value: unknown): string {
	return JSON.stringify(value) ?? 'undefined';
}

it('distinguishes omitted and explicit undefined positions for dynamic strings and arrays', async () => {
	const array = ['x', 2, 'x', null, undefined, '', true];
	const strings = ['x2xnullundefinedtrue🌳x', '🌳a🌳', ''];
	const positions = [-1e30, -8, -2.9, -1, -0.9, 0, 1, 1.9, 5, 1e30, undefined, null, true];
	const print: string[] = [];
	const expected: string[] = [];
	for (const receiver of [...strings, array, []]) {
		const subject = receiver === array ? 'mixed' : js(receiver);
		for (const needle of ['x', '🌳', '', 2, null, undefined, true, 'missing']) {
			print.push(`console.log(Omitted(${subject}, ${js(needle)}));`);
			expected.push(
				String(
					Array.isArray(receiver)
						? receiver.lastIndexOf(needle)
						: receiver.lastIndexOf(String(needle)),
				),
			);
			for (const position of positions) {
				print.push(`console.log(Explicit(${subject}, ${js(needle)}, ${js(position)}));`);
				const index = position === undefined ? undefined : Number(position);
				expected.push(
					String(
						Array.isArray(receiver)
							? receiver.lastIndexOf(needle, index)
							: receiver.lastIndexOf(String(needle), index),
					),
				);
			}
		}
	}
	const source = `function Omitted(receiver: any, needle: any): number {
	return receiver.lastIndexOf(needle);
}
function Explicit(receiver, needle, position): number {
	return receiver.lastIndexOf(needle, position);
}
export function Main(): void {
	const mixed: any[] = ['x', 2, 'x', null, undefined, '', true];
	${print.join('\n\t')}
}`;
	const reversed = reverseModules([{ fileName: 'LastSearch.ts', source }]);
	expect(reversed.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	expect(await runVba(reversed.modules, 'LastSearch.Main')).toEqual({
		lines: expected,
		error: null,
	});
});

it('keeps dynamic reverse-search operand evaluation order and handles an omitted search value', async () => {
	const source = `let order = 0;
function receiver(): any {
	order = order * 10 + 1;
	return ['x', 'y', 'x'];
}
function needle(): string {
	order = order * 10 + 2;
	return 'x';
}
function position(): number {
	order = order * 10 + 3;
	return 1;
}
function MissingValue(receiver: any): number {
	return receiver.lastIndexOf();
}
export function Main(): void {
	const values: any[] = [undefined, 1, undefined];
	console.log(receiver().lastIndexOf(needle(), position()));
	console.log(order);
	console.log(MissingValue(values));
	console.log(MissingValue('uundefined'));
}`;
	const reversed = reverseModules([{ fileName: 'LastSearch.ts', source }]);
	expect(reversed.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	expect(await runVba(reversed.modules, 'LastSearch.Main')).toEqual({
		lines: ['0', '123', '2', '1'],
		error: null,
	});
});

it('diagnoses unsupported argument shapes and rejects a non-string, non-array receiver', async () => {
	const reverse = (body: string) => reverseModules([{ fileName: 'LastSearch.ts', source: body }]);
	for (const call of ['value.lastIndexOf(...[1, 2])', 'value.lastIndexOf(1, 2, 3)']) {
		const result = reverse(`export function Search(value: any) { return ${call}; }`);
		expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([
			expect.objectContaining({
				message: 'Dynamic lastIndexOf accepts at most two scalar arguments',
			}),
		]);
	}
	const result = reverse(`function Search(value: any): number { return value.lastIndexOf('x'); }
export function Main(): void { console.log(Search(null)); }`);
	expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	const output = await runVba(result.modules, 'LastSearch.Main');
	expect(output.lines).toEqual([]);
	expect(output.error).toMatch(/^Type mismatch /);
});
