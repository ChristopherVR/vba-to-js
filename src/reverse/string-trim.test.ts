import { expect, it } from 'vitest';
import { reverseModules } from './index';
import { runVba } from './test-support/execute';

const whitespace = [
	0x0009, 0x000a, 0x000b, 0x000c, 0x000d, 0x0020, 0x00a0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003,
	0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000,
	0xfeff,
];
const significant = [0x0008, 0x0085, 0x180e, 0x200b, 0x2060];
const values = [
	...whitespace.map((c) => [c, 65, c]),
	...significant.map((c) => [0x20, c, 65, c, 0xfeff]),
	whitespace,
	[],
	[9, 65, 9, 66, 9],
];

for (const method of ['trim', 'trimStart', 'trimEnd'] as const) {
	it(`preserves ECMAScript whitespace boundaries for ${method}`, async () => {
		const source = `function measure(s: string): string {
	if (s.length === 0) return 'empty';
	return s.length + ':' + s.codePointAt(0) + ':' + s.codePointAt(s.length - 1);
}
export function Main(): void {
	${values.map((units) => `console.log(measure(String.fromCharCode(${units.join(', ')}).${method}()));`).join('\n\t')}
}`;
		const actual = reverseModules([{ fileName: 'Whitespace.ts', source }]);
		expect(actual.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
		const expected = values.map((units) => {
			const result = String.fromCharCode(...units)[method]();
			return result
				? `${result.length}:${result.codePointAt(0)}:${result.codePointAt(result.length - 1)}`
				: 'empty';
		});
		expect(await runVba(actual.modules, 'Whitespace.Main')).toEqual({
			lines: expected,
			error: null,
		});
	});
}
