import { describe, expect, it } from 'vitest';
import { reverseModules } from './index';
import { runVba } from './test-support/execute';

describe('reverse substitutes for extended Math, radix formatting, and Object.fromEntries', () => {
	it('runs generated VBA matching JavaScript for Math, toString(radix), and Object.fromEntries', async () => {
		const ts = `
export function Main(): void {
	const r = (x: number): number => Math.round(x * 1e9) / 1e9;
	console.log(r(Math.log2(8)));
	console.log(r(Math.log10(1000)));
	console.log(r(Math.asin(0.5)));
	console.log(r(Math.asin(1)));
	console.log(r(Math.acos(0.5)));
	console.log(r(Math.sinh(0.5)));
	console.log(r(Math.cosh(0.5)));
	console.log(r(Math.tanh(0.5)));
	console.log(r(Math.asinh(0.5)));
	console.log(r(Math.acosh(2)));
	console.log(r(Math.atanh(0.5)));
	console.log(Math.fround(1.5));
	console.log(Math.clz32(1));
	console.log(Math.clz32(0));
	console.log((42).toString(2));
	console.log((-255).toString(36));
	const obj = Object.fromEntries([['a', 1], ['b', 2]]);
	console.log(obj.a + obj.b);
}
`;
		const rev = reverseModules([{ fileName: 'MathDemo.ts', source: ts }]);
		expect(rev.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
		const result = await runVba(rev.modules, 'Main');
		const round = (x: number) => String(Math.round(x * 1e9) / 1e9);
		expect(result).toEqual({
			error: null,
			lines: [
				round(Math.log2(8)),
				round(Math.log10(1000)),
				round(Math.asin(0.5)),
				round(Math.asin(1)),
				round(Math.acos(0.5)),
				round(Math.sinh(0.5)),
				round(Math.cosh(0.5)),
				round(Math.tanh(0.5)),
				round(Math.asinh(0.5)),
				round(Math.acosh(2)),
				round(Math.atanh(0.5)),
				String(Math.fround(1.5)),
				String(Math.clz32(1)),
				String(Math.clz32(0)),
				(42).toString(2),
				(-255).toString(36),
				'3',
			],
		});
	});
});
