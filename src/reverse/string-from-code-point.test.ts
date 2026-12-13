import { expect, it } from 'vitest';
import { reverseModules } from './index';
import { runVba } from './test-support/execute';

const points = [
	0, 65, 32768, 55295, 55296, 56319, 56320, 57343, 57344, 65535, 65536, 128512, 1114111,
];

it('constructs the same UTF-16 string as JavaScript for finite integer code points', async () => {
	const inputs = points.map((point) => [point]).concat([[65, 128512, 65535, 1114111, 66]]);
	const source = `export function Main(): void {
	${inputs.map((row) => `console.log(String.fromCodePoint(${row.join(', ')}));`).join('\n\t')}
	console.log(String.fromCodePoint(...[65, 128512, 66]));
}`;
	const reversed = reverseModules([{ fileName: 'Unicode.ts', source }]);
	expect(reversed.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	expect(await runVba(reversed.modules, 'Unicode.Main')).toEqual({
		lines: [
			...inputs.map((row) => String.fromCodePoint(...row)),
			String.fromCodePoint(65, 128512, 66),
		],
		error: null,
	});
});

it('returns an empty string with no arguments and evaluates arguments once in order', async () => {
	const source = `let order = 0;
function point(digit: number, value: number): number {
	order = order * 10 + digit;
	return value;
}
export function Main(): void {
	console.log('[' + String.fromCodePoint() + ']');
	console.log(String.fromCodePoint(point(1, 65), point(2, 128512), point(3, 66)));
	console.log(order);
}`;
	const reversed = reverseModules([{ fileName: 'Order.ts', source }]);
	expect(reversed.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	expect(await runVba(reversed.modules, 'Order.Main')).toEqual({
		lines: ['[]', String.fromCodePoint(65, 128512, 66), '123'],
		error: null,
	});
});

it.each([-1, -0.5, 65.5, 1114111.5, 1114112, 1e30])(
	'rejects invalid code point %s instead of rounding or wrapping',
	async (point) => {
		const source = `export function Main(): void {
	console.log(String.fromCodePoint(65, ${point}, 66));
}`;
		expect(() => String.fromCodePoint(65, point, 66)).toThrow(RangeError);
		const reversed = reverseModules([{ fileName: 'Bounds.ts', source }]);
		expect(reversed.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
		const result = await runVba(reversed.modules, 'Bounds.Main');
		expect(result.lines).toEqual([]);
		expect(result.error).toContain('Invalid procedure call or argument');
	},
);
