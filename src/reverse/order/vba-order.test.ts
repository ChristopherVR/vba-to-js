import { describe, expect, it } from 'vitest';
import { reverseModules } from '../index';

const BOX = 'class Box { n = 1; up(): number { this.n += 1; return this.n; } }\n';

const written = (line: string, more = ''): string => {
	const source = `${BOX}const xs2 = [1];\n${more}\nexport function f(b: Box, xs: number[]): number | string { ${line} }`;
	return reverseModules([{ fileName: 'Order.ts', source }]).modules[0]?.code ?? '';
};

describe('what Office reads out of order', () => {
	it('keeps a call that changes the member arithmetic reads after it', () => {
		expect(written('return b.up() + b.n * 2;')).toMatch(/kept = b\.up\s[^]*kept \+ b\.n \* 2/);
	});

	it('keeps what a call reads when the next one has a parameter left out', () => {
		const rest = 'xs.push(1); return [xs.length, g(xs.push(4))].join();';
		expect(
			written(rest, 'function g(a: number, b = xs2.length): number { return a + b; }'),
		).toMatch(/kept = TsSupport\.ArrayLength\(xs\)/);
	});

	it('leaves a text that is joined as it is', () => {
		expect(written('return `${b.up()}${b.n}`;')).not.toContain('kept');
	});

	it('writes nothing for an item that is only read', () => {
		expect(written('return (xs[0], b.n);')).not.toContain('Call');
	});
});
