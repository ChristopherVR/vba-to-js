import { expect, it } from 'vitest';
import { reverseModules } from './index';
import { runVba } from './test-support/execute';

const inputs = [
	-1e300, -1e20, -4503599627370497, -4294967297, -65537, -65536, -32769, -1.9, -0.9, 0, 0.9, 1.9,
	65.5, 32768, 55296, 56832, 65535, 65536, 65537, 128512, 4294967297, 4503599627370497, 1e20, 1e300,
];

it('matches JS truncation and unsigned 16-bit wrapping before making VBA characters', async () => {
	const source = `export function Main(): void {
	${inputs.map((n) => `console.log(String.fromCharCode(${n}));`).join('\n\t')}
}`;
	const reversed = reverseModules([{ fileName: 'Unicode.ts', source }]);
	expect(reversed.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	expect(await runVba(reversed.modules, 'Unicode.Main')).toEqual({
		lines: inputs.map((n) => String.fromCharCode(n)),
		error: null,
	});
});

it('handles empty lists, literal spread and evaluates each argument once, in order', async () => {
	const source = `let order = 0;
function unit(digit: number, value: number): number {
	order = order * 10 + digit;
	return value;
}
export function Main(): void {
	console.log('[' + String.fromCharCode() + ']');
	console.log(String.fromCharCode(...[65.9, 65602, -65536 + 67]));
	console.log(String.fromCharCode(unit(1, 65.5), unit(2, 65602), unit(3, -65536 + 67)));
	console.log(order);
}`;
	const reversed = reverseModules([{ fileName: 'Order.ts', source }]);
	expect(reversed.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	expect(await runVba(reversed.modules, 'Order.Main')).toEqual({
		lines: ['[]', 'ABC', 'ABC', '123'],
		error: null,
	});
});
